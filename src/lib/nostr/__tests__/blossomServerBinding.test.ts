// Blossom: il token di autorizzazione deve dire PER QUALE server è stato emesso.
//
// BUD-11 § "Unscoped Tokens" è esplicito: un token senza tag `server` "is valid
// on any Blossom server that accepts it", e per un token di `delete` questo
// significa che, intercettato, può cancellare lo stesso blob anche da un altro
// server. Il difetto non si vede leggendo il codice del client: si vede solo
// guardando i TAG dell'evento che il client firma, ed è quello che fanno questi
// test — decodificano l'header Authorization e leggono la lista dei tag.
//
// Il gemello server è `functions/lib/blossom/auth.ts`, che il tag lo verifica.
// Se il formato dell'uno cambia senza l'altro, è questo file a dirlo.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { uploadBlobBlossom, deleteBlobBlossom, listBlobsBlossom } from '../blossom'
import type { LoginMethod } from '../../../store/authStore'

// La firma passa da un Web Worker, che in Node non esiste. Il finto `signEvent`
// restituisce il template ricevuto: i tag sono esattamente quelli che interessa
// verificare, quindi il mock non deve inventarne.
vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    signEvent: async (t: object) => ({ ...t, id: 'a'.repeat(64), pubkey: 'b'.repeat(64), sig: 'c'.repeat(128) }),
  }),
}))

const LOGIN: LoginMethod = 'nsec'
const PUB = 'd'.repeat(64)

/** I tag del token firmato, letti dall'header Authorization. */
function tagDelToken(authHeader: string): string[][] {
  const b64 = authHeader.replace(/^Nostr\s+/i, '')
  return (JSON.parse(atob(b64)) as { tags: string[][] }).tags
}

/** L'header Authorization della prima chiamata fatta a `fetch`. */
function authHeaderInviato(): string {
  const chiamata = vi.mocked(fetch).mock.calls[0]
  const init = chiamata[1] as RequestInit
  return (init.headers as Record<string, string>).Authorization
}

function fileDiProva(): File {
  return new File([new Uint8Array([1, 2, 3, 4])], 'chunk', { type: 'application/octet-stream' })
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('binding del token Blossom al server (BUD-11)', () => {
  it('upload: il token dichiara il dominio del server di destinazione', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://blossom.example/x' }), { status: 200 })))
    await uploadBlobBlossom(fileDiProva(), 'https://blossom.example', LOGIN)
    expect(tagDelToken(authHeaderInviato())).toContainEqual(['server', 'blossom.example'])
  })

  it('delete: idem, ed è il verbo per cui il binding conta di più', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 200 })))
    await deleteBlobBlossom('a'.repeat(64), 'https://blossom.example', LOGIN)
    expect(tagDelToken(authHeaderInviato())).toContainEqual(['server', 'blossom.example'])
  })

  it('list: idem', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200 })))
    await listBlobsBlossom('https://blossom.example', PUB, LOGIN)
    expect(tagDelToken(authHeaderInviato())).toContainEqual(['server', 'blossom.example'])
  })

  it('la porta esplicita fa parte del dominio: in sviluppo il server è localhost:8788', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://blossom.example/x' }), { status: 200 })))
    await uploadBlobBlossom(fileDiProva(), 'http://localhost:8788/blossom', LOGIN)
    // Confrontare la sola hostname farebbe combaciare un token emesso per
    // localhost:9999: il server, dal canto suo, legge `new URL(request.url).host`.
    expect(tagDelToken(authHeaderInviato())).toContainEqual(['server', 'localhost:8788'])
  })

  it('il dominio è normalizzato in minuscolo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://blossom.example/x' }), { status: 200 })))
    await uploadBlobBlossom(fileDiProva(), 'https://Blossom.Example/Path', LOGIN)
    expect(tagDelToken(authHeaderInviato())).toContainEqual(['server', 'blossom.example'])
  })

  it('il percorso del server non finisce nel tag: BUD-11 vuole il dominio nudo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://blossom.example/x' }), { status: 200 })))
    await uploadBlobBlossom(fileDiProva(), 'https://blossom.example/blossom', LOGIN)
    const server = tagDelToken(authHeaderInviato()).filter((t) => t[0] === 'server')
    expect(server).toEqual([['server', 'blossom.example']])
  })

  it('delete: rifiuta sha256 non hex64 prima di chiamare fetch', async () => {
    const fetchSpy = vi.fn(async () => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    for (const bad of ['../admin', 'abcd', 'g'.repeat(64), 'a'.repeat(64) + '?x=1', '']) {
      await expect(deleteBlobBlossom(bad, 'https://blossom.example', LOGIN)).rejects.toThrow(/SHA-256/i)
    }
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
