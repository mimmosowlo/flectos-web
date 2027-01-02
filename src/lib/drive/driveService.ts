// Orchestrazione del Drive: cifra/carica/scarica/elimina file su Blossom e
// sincronizza il manifest (blob cifrato + puntatore NIP-78). Consumer di Blossom,
// zero server nuovo. Spec: design interno Fase Drive §3.
//
// I file grandi sono spezzati in chunk (< cap per-blob del server): si supera il
// limite body di Cloudflare e la memoria resta a ~un chunk. Cross-device richiede
// la stessa DB-key (login seed-derived), come il backup. Tutti i blob (chunk +
// manifest) stanno sul server corrente.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { useAuthStore, type LoginMethod } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { uploadBlobBlossom, deleteBlobBlossom, BlossomUploadError } from '../nostr/blossom'
import { encryptBytes, decryptBytes, generateFileKey, exportKeyB64, importKeyB64 } from '../crypto/blobCrypto'
import { decryptMediaToBlob, safeBlobMime } from '../media/mediaCrypto'
import { prepareImageForUpload, shouldCompressImage } from '../media/compressImage'
import {
  encryptManifest, decryptManifest, validateManifest, type DriveManifest, type DriveEntry, type DriveChunk,
} from './manifest'
import { publishDrivePointer, fetchDrivePointerEx, type ManifestRef } from './pointer'
import { resolveDriveDbKey, driveKeyAvailable, convergeOnCurrentPointer } from './driveDbKey'
import { fetchVerifiedManifestBytes } from './manifestFetch'
import { t } from '../../i18n'

// Cap per file INTERO. Il file viene spezzato in chunk (< cap per-blob del server),
// così si supera il limite body di Cloudflare e la memoria resta limitata a un chunk.
export const MAX_FILE_BYTES = 10 * 1024 * 1024 * 1024 // 10 GiB

// Dimensione del chunk in PLAINTEXT. Il ciphertext è +28 byte (IV+tag), quindi
// deve restare comodamente sotto MAX_BLOB_BYTES del server (100 MiB). 32 MiB tiene
// il picco di memoria (plaintext+ciphertext ≈ 64 MiB) gestibile anche su mobile.
export const CHUNK_SIZE = 32 * 1024 * 1024
const MANIFEST_TYPE = 'application/vnd.flectos.drive-manifest'

export function driveServer(): string {
  return useSettingsStore.getState().blossomServer
}

/** Drive utilizzabile? La DB-key canonica è risolta dall'escrow (driveDbKey):
 *  disponibili i login locali con privkey e i login remoti (signer + escrow). */
export function driveAvailable(): boolean {
  return driveKeyAvailable()
}

// --- manifest ---------------------------------------------------------------

// Esito del caricamento del manifest. Distinguere i motivi è CRITICO: un manifest
// "irraggiungibile/non valido" NON deve essere trattato come "vuoto", altrimenti un
// upload successivo sovrascriverebbe il puntatore ai file reali (perdita dati).
export type ManifestLoad =
  | { ok: true; manifest: DriveManifest; sha: string; prevSha?: string; rolledBack?: boolean }
  | { ok: false; reason: 'no-key' | 'no-pointer' | 'unreachable' | 'invalid' }

// Scarica+decifra+valida un singolo blob manifest. Separa 'unreachable' (blob
// assente/rete) da 'invalid' (decifratura o validazione fallite).
async function tryLoadBlob(ref: ManifestRef, key: CryptoKey): Promise<
  { ok: true; manifest: DriveManifest } | { ok: false; reason: 'unreachable' | 'invalid' }
> {
  const fetched = await fetchVerifiedManifestBytes(ref.server, ref.sha256)
  if (!fetched.ok) return fetched
  try {
    const m = validateManifest(await decryptManifest(fetched.bytes, key))
    return m ? { ok: true, manifest: m } : { ok: false, reason: 'invalid' }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}

export async function loadManifest(): Promise<ManifestLoad> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  // DB-key CANONICA (escrow-first, tutti i login): non la getDbKey() at-rest, che
  // diverge tra metodi di login (vedi driveDbKey.ts).
  const key = await resolveDriveDbKey()
  if (!publicKey || !key) return { ok: false, reason: 'no-key' }
  const pf = await fetchDrivePointerEx(publicKey, loginMethod)
  if (pf.status === 'absent') { console.warn('[drive] manifest: nessun puntatore (drive nuovo)'); return { ok: false, reason: 'no-pointer' } }
  if (pf.status === 'offline') { console.warn('[drive] manifest: relay non raggiungibili'); return { ok: false, reason: 'unreachable' } }
  // L4: puntatore presente ma illeggibile → NON è un drive vuoto (rischio clobber): read-only.
  if (pf.status === 'unreadable') { console.warn('[drive] manifest: puntatore presente ma non decifrabile/valido'); return { ok: false, reason: 'invalid' } }

  const ptr = pf.pointer
  const cur = await tryLoadBlob({ sha256: ptr.sha256, server: ptr.server }, key)
  if (cur.ok) return { ok: true, manifest: cur.manifest, sha: ptr.sha256, prevSha: ptr.prev?.sha256 }

  // L2: manifest corrente illeggibile → prova il precedente (rollback autonomo).
  if (ptr.prev) {
    const prev = await tryLoadBlob(ptr.prev, key)
    if (prev.ok) {
      console.warn('[drive] manifest corrente illeggibile: rollback automatico al precedente')
      return { ok: true, manifest: prev.manifest, sha: ptr.prev.sha256, rolledBack: true }
    }
  }

  // L3 (convergenza, regola 4): il puntatore corrente è autorevole. Prova le
  // chiavi candidate (HKDF se login locale, blob at-rest, escrow) sul blob
  // corrente e adotta la vincente, ripubblicandola come escrow. È così che un
  // Drive scritto con un metodo di login diverso torna leggibile e converge su
  // UNA chiave, senza perdere il manifest corrente.
  const conv = await convergeOnCurrentPointer(publicKey, loginMethod)
  if (conv && conv.manifest) {
    console.warn('[drive] manifest decifrato con chiave candidata: convergenza escrow completata')
    return { ok: true, manifest: conv.manifest, sha: ptr.sha256 }
  }

  console.warn(`[drive] manifest non caricabile (${cur.reason})`)
  return { ok: false, reason: cur.reason }
}

/** Compat: manifest o null (per usi che non hanno bisogno del motivo, es. usage). */
export async function fetchManifest(): Promise<{ manifest: DriveManifest; sha: string } | null> {
  const r = await loadManifest()
  return r.ok ? { manifest: r.manifest, sha: r.sha } : null
}

// Rilegge dal server il blob appena caricato e lo decifra/valida: garanzia
// read-after-write. Se fallisce, il chiamante NON deve pubblicare il puntatore.
async function verifyManifestReadable(server: string, sha: string, key: CryptoKey): Promise<void> {
  const fetched = await fetchVerifiedManifestBytes(server, sha)
  if (!fetched.ok) {
    throw new Error(t('drive.error.manifestUnreadable', { status: fetched.reason }))
  }
  const m = validateManifest(await decryptManifest(fetched.bytes, key))
  if (!m) throw new Error(t('drive.error.manifestVerifyFailed'))
}

/**
 * Cifra+carica il manifest, VERIFICA che sia rileggibile (L1: read-after-write) e
 * solo allora pubblica il puntatore (con `prev` = manifest precedente, per il
 * rollback autonomo). Ritorna il nuovo sha. Se la verifica fallisce lancia PRIMA
 * di toccare il puntatore → il Drive resta sul manifest precedente (mai brick).
 */
export async function putManifest(m: DriveManifest, prev?: ManifestRef): Promise<string> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  // Scrive SEMPRE con la chiave canonica (escrow): è l'unica che ogni metodo di
  // login può risolvere, quindi il manifest resta leggibile cross-device/cross-login.
  const key = await resolveDriveDbKey()
  if (!publicKey || !key) throw new Error(t('drive.error.keyMissing'))
  const server = driveServer()
  const bytes = await encryptManifest(m, key)
  const sha = bytesToHex(sha256(bytes))
  const file = new File([bytes as BlobPart], 'drive-manifest', { type: MANIFEST_TYPE })
  await uploadBlobBlossom(file, server, loginMethod)
  await verifyManifestReadable(server, sha, key) // L1
  await publishDrivePointer(publicKey, { sha256: sha, server, prev }, loginMethod)
  return sha
}

/** Ripubblica SOLO il puntatore (nessun upload): usato dal self-heal del rollback. */
export async function repointManifest(ref: ManifestRef, prev?: ManifestRef): Promise<void> {
  const { publicKey, loginMethod } = useAuthStore.getState()
  if (!publicKey) throw new Error('Non autenticato.')
  await publishDrivePointer(publicKey, { sha256: ref.sha256, server: ref.server, prev }, loginMethod)
}

// --- file (chunked) ---------------------------------------------------------

export interface UploadedFile { size: number; key: string; mime: string; name: string; chunks: DriveChunk[] }

// Chunk caricati in parallelo con concorrenza limitata: bilancia velocità e
// memoria (al più UPLOAD_CONCURRENCY chunk in RAM = ~conc × 2 × CHUNK_SIZE).
const UPLOAD_CONCURRENCY = 3

// --- ripresa dell'upload -----------------------------------------------------
//
// A COSA SERVE. Un file da 1,55 GB sono ~50 chunk: se il trentesimo fallisce, il
// tentativo successivo non deve ricaricare i primi ventinove. Senza ripresa non
// era solo lento: era IMPOSSIBILE, perché la chiave del file veniva rigenerata a
// ogni tentativo, e con essa cambiavano gli hash dei chunk già caricati — il
// server li vedeva come blob nuovi e li contava di nuovo nel freno anti-churn,
// così «riprova più tardi» non poteva mai riuscire.
//
// PERCHÉ SOLO IN MEMORIA. La chiave del file è ciò che rende riusabili i chunk
// già caricati: persisterla significherebbe tenere una chiave di decifratura su
// disco e gestirne la pulizia, per coprire il caso in cui l'utente ricarica la
// pagina. In sessione il costo è zero e copre il caso vero (riprovare dopo un
// guasto). Chi ricarica la pagina riparte da capo, ed è una scelta dichiarata.

interface UploadResume {
  fileKey: CryptoKey
  /** Indice → chunk già caricato. Le posizioni vuote vanno ancora fatte. */
  chunks: DriveChunk[]
  /** Sha dei primi byte del plaintext: distingue due file con la stessa impronta. */
  testaSha: string
}

const resumeByFile = new Map<string, UploadResume>()

export function clearUploadResumeCache(): void {
  resumeByFile.clear()
}

/**
 * Impronta del file per la ripresa: nome, dimensione e data di modifica.
 *
 * È un INDIZIO, non una prova: due file diversi possono condividerla (stesso
 * nome, stessa dimensione, stessa data al millisecondo). Da sola non basta a
 * riprendere — vedi [testaSha], che la verifica sul contenuto.
 */
function improntaFile(f: File): string {
  return `${f.name}\u0000${f.size}\u0000${f.lastModified}`
}

/** Quanti byte di plaintext bastano a distinguere due file. */
const TESTA_BYTE = 64 * 1024

/**
 * Sha dei primi 64 KiB del file.
 *
 * Serve a NON riprendere il file sbagliato. Riprendere significa riusare i chunk
 * già caricati per posizione: se due file condividessero l'impronta, il file
 * scaricato sarebbe un incrocio dei due, e l'utente lo scoprirebbe solo al
 * download — il modo peggiore di scoprire un difetto. Leggere 64 KiB costa nulla
 * anche su un file da GB, e rende impossibile l'incrocio.
 */
async function testaSha(f: File): Promise<string> {
  const testa = new Uint8Array(await f.slice(0, Math.min(TESTA_BYTE, f.size)).arrayBuffer())
  return bytesToHex(sha256(testa))
}

/** Sha dei chunk caricati per upload interrotti e non ancora nel manifest. */
export function pendingResumeShas(): string[] {
  const out: string[] = []
  for (const r of resumeByFile.values()) for (const c of r.chunks) if (c) out.push(c.sha256)
  return out
}

/**
 * `pagehide` sta chiudendo davvero la pagina, o la sta mettendo in frigo?
 *
 * `pagehide` NON significa «chiusura»: scatta anche quando la pagina entra nella
 * bfcache, ed è il caso normale su mobile quando si passa a un'altra app o si
 * blocca il telefono. Lì `persisted` è `true` e la pagina può tornare viva con
 * la sua memoria intatta — quindi con la chiave che rende riusabili i chunk già
 * caricati.
 *
 * Trattare quel caso come una chiusura avrebbe fatto esattamente il contrario di
 * ciò che la ripresa esiste per fare: mettere la PWA in secondo piano durante un
 * upload da 1,55 GB avrebbe cancellato i chunk caricati e obbligato a ricominciare
 * da zero al ritorno. Il costo dell'errore opposto — non liberare chunk di una
 * pagina che poi viene scartata — è quota occupata, recuperabile da «Libera
 * spazio» in Impostazioni.
 */
export function chiusuraDefinitiva(e: Pick<PageTransitionEvent, 'persisted'>): boolean {
  return !e.persisted
}

/**
 * Dimentica ogni stato di ripresa e restituisce gli sha rimasti orfani.
 *
 * Si chiama alla chiusura della pagina: da lì in poi nessun tentativo potrà
 * riprendere quei chunk (la chiave muore con la pagina), quindi vanno liberati.
 */
export function dropResumeStates(): string[] {
  const shas = pendingResumeShas()
  resumeByFile.clear()
  return shas
}

/**
 * Quante volte ritentare lo STESSO chunk in linea, e per quanto a lungo.
 *
 * Un'attesa lunga non si fa qui: un tetto orario può chiedere minuti, e una
 * barra di avanzamento ferma per minuti è peggio di una frase che spiega cosa
 * succede. Oltre il minuto l'errore esce con lo stato di ripresa intatto, e
 * riprende quando è l'utente a riprovare.
 */
const CHUNK_TENTATIVI_MAX = 4
const ATTESA_429_MAX_MS = 60_000
const BACKOFF_BASE_MS = 1_500
const BACKOFF_MAX_MS = 15_000

/** Millisecondi da aspettare prima del tentativo successivo, o null per rinunciare. */
function attesaPrimaDiRitentare(e: unknown, tentativo: number): number | null {
  if (!(e instanceof BlossomUploadError)) return null
  if (tentativo >= CHUNK_TENTATIVI_MAX) return null
  if (e.status === 429) {
    const ms = (e.retryAfterSec ?? 60) * 1000
    return ms <= ATTESA_429_MAX_MS ? ms : null
  }
  // Rete caduta (`status === null`) e 5xx sono transitori: si ritenta con
  // attesa crescente. Un 402 o un 413 no: la richiesta è respinta nel merito, e
  // ripeterla identica darebbe lo stesso esito bruciando traffico — su un file
  // da GB significa ricaricare centinaia di MB per niente.
  if (e.status === null || e.status >= 500) {
    return Math.min(BACKOFF_BASE_MS * 2 ** (tentativo - 1), BACKOFF_MAX_MS)
  }
  return null
}

/** Carica un chunk, ritentando i guasti transitori e aspettando su un 429. */
async function caricaChunk(
  blob: File,
  server: string,
  loginMethod: LoginMethod,
  onAttesa: ((secondi: number) => void) | undefined,
): Promise<void> {
  for (let tentativo = 1; ; tentativo++) {
    try {
      await uploadBlobBlossom(blob, server, loginMethod)
      return
    } catch (e) {
      const attesa = attesaPrimaDiRitentare(e, tentativo)
      if (attesa === null) throw e
      onAttesa?.(Math.ceil(attesa / 1000))
      await new Promise((r) => setTimeout(r, attesa))
    }
  }
}

export interface UploadOptions {
  /**
   * Dimensione del chunk in byte. Default: CHUNK_SIZE.
   *
   * Iniettabile per i test, come i `deps` della sessione di chiamata: verificare
   * la ripresa con chunk da 32 MiB vorrebbe dire allocare e cifrare decine di MB
   * per controllare degli indici.
   */
  chunkBytes?: number
  /** Preserva esplicitamente i metadati originali (EXIF/GPS) delle foto caricate su Drive. */
  keepOriginalMetadata?: boolean
}

/**
 * Cifra (chiave per-file) e carica un file spezzandolo in chunk, con un pool di
 * worker (concorrenza limitata). Ogni worker legge il suo pezzo via File.slice()
 * appena prima di caricarlo → memoria contenuta anche per file da GB. onProgress
 * riporta (chunk fatti, totale); in caso di errore allega all'eccezione i chunk
 * già caricati come `uploadedChunks` per il GC dello store, e `resumable: true`
 * quando lo stato di ripresa è stato conservato (in quel caso lo store NON deve
 * cancellarli: servono al tentativo successivo).
 *
 * `waitingSec` è il terzo argomento di onProgress: c'è solo mentre si aspetta un
 * 429, così la UI può dire che è il server a chiedere di attendere invece di
 * sembrare bloccata.
 */
export async function uploadFileBlob(
  file: File,
  onProgress?: (done: number, total: number, waitingSec?: number) => void,
  opts?: UploadOptions,
): Promise<UploadedFile> {
  if (file.size > MAX_FILE_BYTES) throw new Error('file_too_large')
  const preparedFile =
    !opts?.keepOriginalMetadata && shouldCompressImage(file.type, true)
      ? await prepareImageForUpload(file, { compress: false, stripMetadata: true })
      : file
  const { loginMethod, publicKey } = useAuthStore.getState()
  const server = driveServer()
  const chunkBytes = opts?.chunkBytes ?? CHUNK_SIZE
  // Con la pubkey nella chiave: cambiando identità senza ricaricare la pagina,
  // lo stesso file NON riprende i chunk (e la fileKey) dell'identità precedente.
  const chiaveRipresa = `${publicKey ?? ''}:${improntaFile(file)}`
  const total = Math.max(1, Math.ceil(preparedFile.size / chunkBytes))
  const improntaTesta = await testaSha(preparedFile)
  // Si riprende solo se la geometria combacia (stesso numero di chunk) E se i
  // primi byte sono gli stessi: l'impronta da sola può combaciare per due file
  // diversi, e riusare i chunk dell'uno dentro l'altro produrrebbe un file
  // corrotto che l'utente scoprirebbe solo al download.
  const salvato = resumeByFile.get(chiaveRipresa)
  const ripresa =
    salvato && salvato.chunks.length === total && salvato.testaSha === improntaTesta ? salvato : undefined
  if (salvato && !ripresa) resumeByFile.delete(chiaveRipresa)
  const fileKey = ripresa?.fileKey ?? (await generateFileKey())
  const chunks: DriveChunk[] = ripresa ? [...ripresa.chunks] : new Array(total)
  const uploadedShas: string[] = chunks.filter(Boolean).map((c) => c.sha256)
  let done = uploadedShas.length
  let next = 0
  let aborted = false
  onProgress?.(done, total)

  async function worker() {
    while (!aborted) {
      const i = next++
      if (i >= total) return
      // Già caricato in un tentativo precedente: si salta, e la chiave del file è
      // la stessa. Non è solo un risparmio di rete: ricifrare produrrebbe un
      // ciphertext DIVERSO (l'IV è casuale a ogni cifratura), quindi un blob
      // nuovo su R2 e un secondo riferimento nel freno anti-churn — cioè
      // esattamente il problema che la ripresa esiste per non avere.
      if (chunks[i]) continue
      try {
        const slice = preparedFile.slice(i * chunkBytes, (i + 1) * chunkBytes)
        const ct = await encryptBytes(new Uint8Array(await slice.arrayBuffer()), fileKey)
        const sha = bytesToHex(sha256(ct))
        await caricaChunk(
          new File([ct as BlobPart], 'blob', { type: 'application/octet-stream' }),
          server,
          loginMethod,
          (secondi) => onProgress?.(done, total, secondi),
        )
        chunks[i] = { sha256: sha, size: ct.length }
        uploadedShas.push(sha)
        onProgress?.(++done, total)
      } catch (e) {
        aborted = true
        throw e
      }
    }
  }

  const operai = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, total) }, () => worker())
  try {
    await Promise.all(operai)
  } catch (e) {
    // PRIMA di fotografare lo stato: gli altri worker sono ancora in volo e
    // `Promise.all` rifiuta senza aspettarli. Senza questa attesa continuerebbero
    // a caricare chunk DOPO che questa funzione è uscita — in parallelo a un
    // eventuale retry, che ricifrerebbe gli stessi pezzi con un IV nuovo e
    // lascerebbe su R2 blob che nessuno riferisce. Aspettarli rende l'errore un
    // punto fermo: quello che è stato caricato è tutto qui dentro.
    await Promise.allSettled(operai)
    const err = e instanceof Error ? e : new Error(String(e))
    const allegato = err as { uploadedChunks?: string[]; resumable?: boolean }
    allegato.uploadedChunks = uploadedShas
    if (err instanceof BlossomUploadError && (err.status === null || err.status === 429 || err.status >= 500)) {
      // Guasto transitorio: i chunk restano dov'erano e la chiave con loro.
      resumeByFile.set(chiaveRipresa, { fileKey, chunks, testaSha: improntaTesta })
      allegato.resumable = true
    } else {
      // Guasto definitivo (quota, dimensione, autorizzazione) o file troppo
      // grande: la ripresa non servirebbe a niente, e i chunk diventano orfani.
      resumeByFile.delete(chiaveRipresa)
    }
    throw err
  }
  resumeByFile.delete(chiaveRipresa)
  return {
    size: preparedFile.size,
    key: await exportKeyB64(fileKey),
    mime: preparedFile.type || 'application/octet-stream',
    name: preparedFile.name,
    chunks,
  }
}

const HEX64 = /^[0-9a-f]{64}$/i

async function fetchDecryptChunk(server: string, sha: string, key: CryptoKey): Promise<Uint8Array> {
  // W-SEC-7: l'hash del chunk va validato prima di comporre l'URL (niente path
  // traversal sul server Blossom) e verificato sui byte cifrati scaricati prima
  // della decifratura (un server ostile non può scambiare o riordinare chunk).
  if (!HEX64.test(sha)) throw new Error(t('drive.error.downloadFailed'))
  const res = await fetch(`${server.replace(/\/+$/, '')}/${sha}`, { referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(t('drive.error.downloadFailed'))
  const ct = new Uint8Array(await res.arrayBuffer())
  if (bytesToHex(sha256(ct)) !== sha.toLowerCase()) throw new Error(t('drive.error.downloadFailed'))
  return decryptBytes(ct, key)
}

/**
 * Scarica e decifra una lista di chunk (server + chiave espliciti) ricomponendoli
 * in un Blob. Ogni chunk decifrato è copiato in un Blob (browser storage) e
 * rilasciato dall'heap JS → memoria limitata. Riusato dal Drive e dalla share.
 */
export async function downloadChunks(
  chunks: DriveChunk[], keyB64: string, mime: string, server: string,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const key = await importKeyB64(keyB64)
  const parts: BlobPart[] = []
  onProgress?.(0, chunks.length)
  for (let i = 0; i < chunks.length; i++) {
    parts.push(new Blob([(await fetchDecryptChunk(server, chunks[i].sha256, key)) as BlobPart]))
    onProgress?.(i + 1, chunks.length)
  }
  // MIME sanitizzato (XSS #2): `mime` viene dal ShareDescriptor / manifest, non
  // fidato. Il preview di Drive-share (SharePage) renderizza questo blob → un
  // type svg/html sarebbe un documento attivo. safeBlobMime lo riduce a inerte.
  return new Blob(parts, { type: safeBlobMime(mime) })
}

// Sink minimale: compatibile sia con WritableStream<Uint8Array> sia con il
// FileSystemWritableFileStream della File System Access API.
type ChunkSink = { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } }

/** Streaming su disco di una lista di chunk (server + chiave espliciti). */
export async function streamChunks(
  chunks: DriveChunk[], keyB64: string, server: string, writable: ChunkSink,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const key = await importKeyB64(keyB64)
  const writer = writable.getWriter()
  onProgress?.(0, chunks.length)
  try {
    for (let i = 0; i < chunks.length; i++) {
      await writer.write(await fetchDecryptChunk(server, chunks[i].sha256, key))
      onProgress?.(i + 1, chunks.length)
    }
  } finally {
    await writer.close()
  }
}

/**
 * Scarica e decifra un allegato chat (blob singolo su Blossom, formato mediaCrypto).
 * Con chiave+nonce verifica l'integrità (SHA-256 == chat.sha256) e decifra; senza
 * (blob in chiaro, gruppi legacy) scarica direttamente.
 */
async function downloadChatEntry(entry: DriveEntry): Promise<Blob> {
  const c = entry.chat
  if (!c) throw new Error('entry senza riferimento chat')
  // `url` è autoritativo (plaintext NIP-96); per le entry E2EE storiche senza url
  // si ricostruisce dall'indirizzo content-addressed su Blossom.
  const url = c.url || `${c.server.replace(/\/+$/, '')}/${c.sha256}`
  if (c.key && c.nonce) {
    // Decifra direttamente in un Blob: NIENTE fetch() su un blob: URL (che
    // connect-src bloccherebbe → l'anteprima/il download degli allegati falliva).
    return decryptMediaToBlob(url, c.key, c.nonce, c.sha256, entry.mime)
  }
  // Allegato in chiaro (gruppi legacy): download diretto, nessuna decifratura.
  // W-SEC-7: solo URL HTTP(S), senza referrer, e MIME sanitizzato per evitare
  // che un host ostile serva HTML/SVG come Blob attivo.
  if (!/^https?:\/\//i.test(url)) throw new Error(t('drive.error.downloadFailed'))
  const res = await fetch(url, { referrerPolicy: 'no-referrer' })
  if (!res.ok) throw new Error(t('drive.error.downloadFailed'))
  const rawType = res.headers.get('content-type')?.split(';')[0]?.trim() || entry.mime
  return new Blob([await res.arrayBuffer()], { type: safeBlobMime(rawType) })
}

/** Scarica e decifra un file del Drive (chunk) o un allegato chat (blob singolo). */
export function downloadFileBlob(entry: DriveEntry, onProgress?: (done: number, total: number) => void): Promise<Blob> {
  if (entry.chat) { onProgress?.(1, 1); return downloadChatEntry(entry) }
  return downloadChunks(entry.chunks, entry.key, entry.mime, driveServer(), onProgress)
}

/** Streaming su disco di un file del Drive (File System Access API). Adatto a decine di GB. */
export async function streamFileToWritable(entry: DriveEntry, writable: ChunkSink, onProgress?: (done: number, total: number) => void): Promise<void> {
  // Allegato chat = blob singolo (piccolo): niente streaming a chunk, scrivi e chiudi.
  if (entry.chat) {
    const blob = await downloadChatEntry(entry)
    const writer = writable.getWriter()
    onProgress?.(0, 1)
    try {
      await writer.write(new Uint8Array(await blob.arrayBuffer()))
      onProgress?.(1, 1)
    } finally {
      await writer.close()
    }
    return
  }
  return streamChunks(entry.chunks, entry.key, driveServer(), writable, onProgress)
}

/** Elimina un blob dal server (best-effort). Usato per chunk e manifest. */
export async function deleteFileBlob(sha256Hex: string): Promise<void> {
  const { loginMethod } = useAuthStore.getState()
  await deleteBlobBlossom(sha256Hex, driveServer(), loginMethod).catch(() => {})
}
