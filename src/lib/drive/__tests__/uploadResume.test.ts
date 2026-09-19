// Ripresa dell'upload del Drive.
//
// Il caso che questi test bloccano è quello segnalato in uso reale: un file da
// 1,55 GB falliva a metà con un 429, e il tentativo successivo non poteva
// riuscire — la chiave del file veniva rigenerata, quindi i chunk già caricati
// avevano hash nuovi e il server li contava di nuovo. «Riprova più tardi» era una
// promessa che il codice non poteva mantenere.
//
// Qui si verificano le invarianti che la rendono mantenibile:
//   1. la chiave del file SOPRAVVIVE al tentativo fallito (senza, i chunk già
//      caricati sarebbero illeggibili: il file scaricato sarebbe corrotto);
//   2. i chunk già caricati NON si ricaricano;
//   3. un guasto transitorio conserva lo stato, uno definitivo (402, 413) lo
//      butta e consegna i chunk allo store per la cancellazione;
//   4. l'upload non esce lasciandosi dietro worker ancora in volo.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

// Il modulo Blossom è sostituito per intero, con una classe d'errore IDENTICA a
// quella vera (driveService la usa con `instanceof`).
const h = vi.hoisted(() => {
  class BlossomUploadError extends Error {
    constructor(
      message: string,
      public status: number | null,
      public retryAfterSec?: number,
    ) {
      super(message)
      this.name = 'BlossomUploadError'
    }
  }
  return {
    BlossomUploadError,
    uploadBlobBlossom: vi.fn<(f: File) => Promise<string>>(),
    deleteBlobBlossom: vi.fn<(sha: string) => Promise<void>>(),
  }
})

vi.mock('../../nostr/blossom', () => ({
  uploadBlobBlossom: h.uploadBlobBlossom,
  deleteBlobBlossom: h.deleteBlobBlossom,
  BlossomUploadError: h.BlossomUploadError,
}))
vi.mock('../../../store/authStore', () => ({
  useAuthStore: { getState: () => ({ publicKey: 'p'.repeat(64), loginMethod: 'nsec' }) },
}))
vi.mock('../../../store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ blossomServer: 'https://blossom.example' }) },
}))
vi.mock('../pointer', () => ({ publishDrivePointer: vi.fn(), fetchDrivePointerEx: vi.fn() }))
vi.mock('../driveDbKey', () => ({
  resolveDriveDbKey: vi.fn(async () => null),
  driveKeyAvailable: () => true,
  convergeOnCurrentPointer: vi.fn(async () => null),
}))

import { chiusuraDefinitiva, uploadFileBlob, dropResumeStates, pendingResumeShas } from '../driveService'
import { importKeyB64, decryptBytes } from '../../crypto/blobCrypto'

const CHUNK = 4 // byte: la geometria è quella vera, la dimensione no (vedi UploadOptions)
// Ciphertext di un chunk: IV(12) + plaintext + tag(16). Serve a riconoscere i
// chunk nelle asserzioni: con 4 byte di plaintext sono 32, con 2 sono 30.
const CT_4 = 32
const CT_2 = 30

/**
 * File identico a se stesso fra due chiamate: nome, dimensione e mtime formano
 * l'impronta di ripresa. Nomi diversi = impronte diverse, così i test non si
 * scambiano lo stato.
 */
function fileDiProva(nome: string, bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])): File {
  return new File([bytes as BlobPart], nome, { type: 'application/octet-stream', lastModified: 1_760_000_000_000 })
}

/** Upload riuscito: registra il ciphertext per poterlo decifrare dopo. */
function depositoDi(deposito: { sha: string; bytes: Uint8Array }[]) {
  return async (f: File): Promise<string> => {
    const bytes = new Uint8Array(await f.arrayBuffer())
    const sha = bytesToHex(sha256(bytes))
    deposito.push({ sha, bytes })
    return `https://blossom.example/${sha}`
  }
}

describe('uploadFileBlob: ripresa dopo un guasto transitorio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    dropResumeStates()
  })

  it('stessa chiave file, e i chunk già caricati non si ricaricano', async () => {
    const caricati: { sha: string; bytes: Uint8Array }[] = []
    // Un 429 con attesa lunga: è transitorio (→ riprendibile) ma non viene
    // ritentato in linea (l'attesa supera il minuto), quindi il primo tentativo
    // esce subito e lascia il file a metà.
    let fallisci = true
    h.uploadBlobBlossom.mockImplementation(async (f: File) => {
      if (fallisci && f.size === CT_2) throw new h.BlossomUploadError('rate', 429, 3600)
      return depositoDi(caricati)(f)
    })

    const primo = await uploadFileBlob(fileDiProva('ripresa.bin'), undefined, { chunkBytes: CHUNK }).catch((e) => e)
    expect(primo).toBeInstanceOf(h.BlossomUploadError)
    expect((primo as { resumable?: boolean }).resumable).toBe(true)
    expect(pendingResumeShas()).toHaveLength(2)

    // Secondo tentativo, stesso file: la chiave è quella di prima e i due chunk
    // già caricati non passano più dal server.
    fallisci = false
    h.uploadBlobBlossom.mockClear()
    const secondo = await uploadFileBlob(fileDiProva('ripresa.bin'), undefined, { chunkBytes: CHUNK })
    expect(h.uploadBlobBlossom).toHaveBeenCalledTimes(1) // solo il chunk mancante
    expect(secondo.chunks).toHaveLength(3)

    // INVARIANTE 1: i chunk del primo tentativo sono decifrabili con la chiave
    // finale. Se la chiave fosse stata rigenerata, il file scaricato sarebbe
    // spazzatura — ed è il difetto che la ripresa introduce quando la chiave non
    // si conserva.
    const chiave = await importKeyB64(secondo.key)
    const primoChunk = caricati.find((c) => c.sha === secondo.chunks[0].sha256)
    expect(primoChunk).toBeDefined()
    expect([...(await decryptBytes(primoChunk!.bytes, chiave))]).toEqual([1, 2, 3, 4])

    // Finito: nessuno stato pendente, niente da ripulire.
    expect(pendingResumeShas()).toEqual([])
    expect(dropResumeStates()).toEqual([])
  })

  it('due tentativi indipendenti non condividono la chiave', async () => {
    h.uploadBlobBlossom.mockImplementation(depositoDi([]))
    const a = await uploadFileBlob(fileDiProva('senza-ripresa.bin'), undefined, { chunkBytes: CHUNK })
    const b = await uploadFileBlob(fileDiProva('senza-ripresa.bin'), undefined, { chunkBytes: CHUNK })
    expect(b.key).not.toBe(a.key)
  })

  it('un guasto definitivo NON è riprendibile e consegna i chunk allo store', async () => {
    h.uploadBlobBlossom.mockImplementation(async (f: File) => {
      if (f.size === CT_4) throw new h.BlossomUploadError('spazio esaurito', 402)
      return depositoDi([])(f)
    })
    const e = await uploadFileBlob(fileDiProva('quota.bin'), undefined, { chunkBytes: CHUNK }).catch((x) => x)
    expect((e as { resumable?: boolean }).resumable).toBeUndefined()
    // Lo store usa `uploadedChunks` per la GC: senza, i chunk caricati resterebbero
    // a consumare quota per un file che non esiste.
    expect((e as { uploadedChunks?: string[] }).uploadedChunks?.length).toBeGreaterThan(0)
    expect(pendingResumeShas()).toEqual([])
  })

  it('aspetta i worker in volo prima di uscire: niente upload dopo il fallimento', async () => {
    let rilascia!: () => void
    const bloccato = new Promise<void>((r) => { rilascia = r })
    h.uploadBlobBlossom.mockImplementation(async (f: File) => {
      // Un chunk lento (2 byte di plaintext) e due che falliscono subito.
      if (f.size === CT_2) {
        await bloccato
        return 'https://blossom.example/lento'
      }
      throw new h.BlossomUploadError('spazio esaurito', 402)
    })

    let uscito = false
    const p = uploadFileBlob(fileDiProva('in-volo.bin'), undefined, { chunkBytes: CHUNK })
      .catch((e) => { uscito = true; return e })
    await new Promise((r) => setTimeout(r, 20))
    // `Promise.all` rifiuta appena il primo worker fallisce: senza aspettare gli
    // altri, la funzione sarebbe già uscita mentre un worker sta ancora caricando
    // — e un retry immediato gli partirebbe in parallelo.
    expect(uscito).toBe(false)
    rilascia()
    const e = await p
    expect((e as Error).message).toBe('spazio esaurito')
    expect(uscito).toBe(true)
  })

  it('non riprende un file diverso con la stessa impronta (nome, dimensione, mtime)', async () => {
    // Primo file: fallisce a metà e lascia uno stato di ripresa.
    let fallisci = true
    h.uploadBlobBlossom.mockImplementation(async (f: File) => {
      if (fallisci && f.size === CT_2) throw new h.BlossomUploadError('rate', 429, 3600)
      return depositoDi([])(f)
    })
    await uploadFileBlob(
      fileDiProva('incrocio.bin', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])),
      undefined,
      { chunkBytes: CHUNK },
    ).catch(() => undefined)
    expect(pendingResumeShas()).toHaveLength(2)

    // Secondo file: STESSI nome, dimensione e mtime, contenuto diverso. Riprendere
    // significherebbe incrociare i chunk dei due file, e l'utente scoprirebbe il
    // file corrotto solo al download.
    fallisci = false
    const caricati: { sha: string; bytes: Uint8Array }[] = []
    h.uploadBlobBlossom.mockClear()
    h.uploadBlobBlossom.mockImplementation(depositoDi(caricati))
    const d = await uploadFileBlob(
      fileDiProva('incrocio.bin', new Uint8Array([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])),
      undefined,
      { chunkBytes: CHUNK },
    )
    // Tutti i chunk ricaricati, e il primo è del file NUOVO.
    expect(h.uploadBlobBlossom).toHaveBeenCalledTimes(3)
    const chiave = await importKeyB64(d.key)
    const primo = caricati.find((c) => c.sha === d.chunks[0].sha256)!
    expect([...(await decryptBytes(primo.bytes, chiave))]).toEqual([11, 12, 13, 14])
    // Lo stato incrociato è stato buttato, non riusato.
    expect(pendingResumeShas()).toEqual([])
  })

  it('un 429 breve viene aspettato e ritentato, con l\'attesa riportata alla UI', async () => {
    let chiamate = 0
    h.uploadBlobBlossom.mockImplementation(async (f: File) => {
      chiamate++
      if (chiamate === 1) throw new h.BlossomUploadError('rate', 429, 0.05)
      return depositoDi([])(f)
    })
    const attese: (number | undefined)[] = []
    const d = await uploadFileBlob(
      fileDiProva('attesa.bin', new Uint8Array([1, 2, 3, 4])),
      (_done, _total, waitingSec) => attese.push(waitingSec),
      { chunkBytes: CHUNK },
    )
    expect(d.chunks).toHaveLength(1)
    expect(chiamate).toBe(2)
    expect(attese).toContain(1) // Math.ceil di 0,05s: la UI può dirlo all'utente
  })

  it('un\'attesa troppo lunga non blocca l\'upload: esce e resta riprendibile', async () => {
    let chiamate = 0
    h.uploadBlobBlossom.mockImplementation(async () => {
      chiamate++
      throw new h.BlossomUploadError('rate', 429, 3600)
    })
    const e = await uploadFileBlob(
      fileDiProva('attesa-lunga.bin', new Uint8Array([1, 2, 3, 4])),
      undefined,
      { chunkBytes: CHUNK },
    ).catch((x) => x)
    expect((e as { resumable?: boolean }).resumable).toBe(true)
    // Un'ora di attesa in linea sarebbe una barra ferma per un'ora: si esce, e si
    // riprende quando lo decide l'utente.
    expect(chiamate).toBe(1)
  })

  it('un 402 non si ritenta: la richiesta è respinta nel merito', async () => {
    let chiamate = 0
    h.uploadBlobBlossom.mockImplementation(async () => {
      chiamate++
      throw new h.BlossomUploadError('quota', 402)
    })
    await uploadFileBlob(
      fileDiProva('merito.bin', new Uint8Array([1, 2, 3, 4])),
      undefined,
      { chunkBytes: CHUNK },
    ).catch(() => undefined)
    expect(chiamate).toBe(1)
  })

  // Il backoff vero è 1,5 s + 3 s + 6 s: questo test li aspetta per davvero, ed è
  // l'unico del file che paga il tempo reale. Con timer finti non si può: sotto
  // ci sono `crypto.subtle` e `arrayBuffer()`, che vogliono l'event loop vero.
  it('i 5xx si ritentano con attesa crescente, fino a un limite finito', async () => {
    let chiamate = 0
    h.uploadBlobBlossom.mockImplementation(async () => {
      chiamate++
      throw new h.BlossomUploadError('giù', 500)
    })
    await uploadFileBlob(
      fileDiProva('cinque-cento.bin', new Uint8Array([1, 2, 3, 4])),
      undefined,
      { chunkBytes: CHUNK },
    ).catch(() => undefined)
    // 4 tentativi in tutto (CHUNK_TENTATIVI_MAX): non un ciclo infinito.
    expect(chiamate).toBe(4)
  }, 30_000)

  it('file troppo grande: nessuno stato salvato', async () => {
    const enorme = { size: 11 * 1024 * 1024 * 1024 } as File
    const e = await uploadFileBlob(enorme, undefined, { chunkBytes: CHUNK }).catch((x) => x)
    expect((e as Error).message).toBe('file_too_large')
    expect(pendingResumeShas()).toEqual([])
  })
})

/**
 * `pagehide` non vuol dire «chiusa».
 *
 * E' il difetto che questa distinzione esiste per impedire: su mobile, passare a
 * un'altra app durante un upload fa scattare `pagehide` con `persisted: true`.
 * Trattarlo come una chiusura cancellava i chunk gia' caricati e costringeva a
 * ricominciare da zero al ritorno — cioe' proprio lo scenario per cui la ripresa
 * era stata scritta.
 */
describe('chiusuraDefinitiva', () => {
  it('la pagina messa in bfcache NON e\' chiusa', () => {
    expect(chiusuraDefinitiva({ persisted: true })).toBe(false)
  })

  it('la pagina scartata e\' chiusa', () => {
    expect(chiusuraDefinitiva({ persisted: false })).toBe(true)
  })
})
