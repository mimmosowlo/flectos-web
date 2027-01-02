// Blossom: come si legge una risposta non-ok dell'upload.
//
// Il punto di questi test è che la CAUSA resti separata dal messaggio. Il Drive
// carica un file da GB in decine di chunk e deve decidere se ritentare: un 5xx o
// un guasto di rete sì, un 402 no. Se l'unica traccia fosse la frase da mostrare
// all'utente, quella decisione finirebbe in una `includes('402')`.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { uploadBlobBlossom, uploadBlobBlossomWithRetry, BlossomUploadError, retryAfterSecondi } from '../blossom'
import type { LoginMethod } from '../../../store/authStore'

// La firma dell'evento di autorizzazione passa da un Web Worker, che in Node non
// esiste: qui interessa la lettura della risposta, non la crittografia.
vi.mock('../../crypto/workerClient', () => ({
  getCryptoWorker: () => ({
    signEvent: async (t: object) => ({ ...t, id: 'a'.repeat(64), pubkey: 'b'.repeat(64), sig: 'c'.repeat(128) }),
  }),
}))

const SERVER = 'https://blossom.example'
const LOGIN: LoginMethod = 'nsec'

function risposta(status: number, headers: Record<string, string> = {}, body = ''): Response {
  return new Response(body, { status, headers })
}

function fileDiProva(): File {
  return new File([new Uint8Array([1, 2, 3, 4])], 'chunk', { type: 'application/octet-stream' })
}

describe('retryAfterSecondi', () => {
  it('legge i secondi', () => {
    expect(retryAfterSecondi(risposta(429, { 'Retry-After': '120' }))).toBe(120)
  })

  it('legge la data HTTP', () => {
    const fra = 90
    const quando = new Date(Date.now() + fra * 1000).toUTCString()
    const n = retryAfterSecondi(risposta(429, { 'Retry-After': quando }))
    // Il calcolo passa da un arrotondamento: si accetta il secondo di scarto.
    expect(n).toBeGreaterThanOrEqual(fra - 1)
    expect(n).toBeLessThanOrEqual(fra + 1)
  })

  it('senza header ripiega su un valore breve, mai su zero', () => {
    expect(retryAfterSecondi(risposta(429))).toBe(60)
    // Una data già passata non deve produrre un'attesa negativa.
    expect(retryAfterSecondi(risposta(429, { 'Retry-After': new Date(0).toUTCString() }))).toBe(1)
  })

  it('un valore assurdo non diventa zero', () => {
    expect(retryAfterSecondi(risposta(429, { 'Retry-After': '0' }))).toBe(1)
  })
})

describe('uploadBlobBlossom: la causa dell\'errore', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('429 → status 429 e secondi di attesa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(429, { 'Retry-After': '45' }, '{"error":"BLOSSOM_UPLOAD_RATE_LIMITED"}')))
    const e = await uploadBlobBlossom(fileDiProva(), SERVER, LOGIN).catch((x) => x)
    expect(e).toBeInstanceOf(BlossomUploadError)
    expect((e as BlossomUploadError).status).toBe(429)
    expect((e as BlossomUploadError).retryAfterSec).toBe(45)
  })

  it('402 → status 402 e nessuna attesa (ritentare non cambierebbe l\'esito)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(402, {}, '{"error":"quota_exceeded"}')))
    const e = await uploadBlobBlossom(fileDiProva(), SERVER, LOGIN).catch((x) => x)
    expect((e as BlossomUploadError).status).toBe(402)
    expect((e as BlossomUploadError).retryAfterSec).toBeUndefined()
  })

  it('5xx → status 5xx, ritentabile', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(503, {}, 'storage_unavailable')))
    const e = await uploadBlobBlossom(fileDiProva(), SERVER, LOGIN).catch((x) => x)
    expect((e as BlossomUploadError).status).toBe(503)
  })

  it('rete caduta → status null (la richiesta non è nemmeno partita)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    const e = await uploadBlobBlossom(fileDiProva(), SERVER, LOGIN).catch((x) => x)
    expect(e).toBeInstanceOf(BlossomUploadError)
    expect((e as BlossomUploadError).status).toBeNull()
  })

  it('il messaggio per l\'utente resta quello tradotto', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => risposta(402, {}, '{"error":"BLOSSOM_FREE_TIER_FULL"}')))
    const e = (await uploadBlobBlossom(fileDiProva(), SERVER, LOGIN).catch((x) => x)) as BlossomUploadError
    // Il codice è il NOSTRO: la frase deve essere quella del dizionario, non il
    // JSON grezzo. Che sia tradotta o meno dipende dalla lingua attiva.
    expect(e.message).not.toContain('{"error"')
    expect(e.message.length).toBeGreaterThan(0)
  })

  it('precomputedSha256 skips file.arrayBuffer()', async () => {
    const file = fileDiProva()
    const spy = vi.spyOn(file, 'arrayBuffer')
    vi.stubGlobal('fetch', vi.fn(async () => risposta(200, {}, JSON.stringify({ url: `https://blossom.example/${'d'.repeat(64)}` }))))
    const url = await uploadBlobBlossom(file, SERVER, LOGIN, undefined, { precomputedSha256: 'd'.repeat(64) })
    expect(url).toBe(`https://blossom.example/${'d'.repeat(64)}`)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('uploadBlobBlossomWithRetry', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
  })

  it('retries 429 respecting Retry-After and succeeds', async () => {
    const delays: number[] = []
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(risposta(429, { 'Retry-After': '3' }, '{"error":"BLOSSOM_UPLOAD_RATE_LIMITED"}'))
      .mockResolvedValueOnce(risposta(200, {}, JSON.stringify({ url: `https://blossom.example/${'e'.repeat(64)}` })))
    vi.stubGlobal('fetch', fetchMock)

    const url = await uploadBlobBlossomWithRetry(fileDiProva(), SERVER, LOGIN, {
      precomputedSha256: 'e'.repeat(64),
      sleep: async (ms) => { delays.push(ms) },
    })
    expect(url).toBe(`https://blossom.example/${'e'.repeat(64)}`)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(delays).toEqual([3000])
  })

  it('retries 503 with exponential backoff and stops after maxAttempts', async () => {
    const delays: number[] = []
    const fetchMock = vi.fn().mockResolvedValue(risposta(503, {}, 'storage_unavailable'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      uploadBlobBlossomWithRetry(fileDiProva(), SERVER, LOGIN, {
        precomputedSha256: 'f'.repeat(64),
        maxAttempts: 3,
        sleep: async (ms) => { delays.push(ms) },
      }),
    ).rejects.toMatchObject({ status: 503 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(delays).toEqual([1500, 3000])
  })

  it('does not retry permanent 402 or 413 errors', async () => {
    const sleep = vi.fn(async () => {})
    const fetchMock = vi.fn().mockResolvedValue(risposta(402, {}, '{"error":"quota_exceeded"}'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      uploadBlobBlossomWithRetry(fileDiProva(), SERVER, LOGIN, { precomputedSha256: 'a'.repeat(64), sleep }),
    ).rejects.toMatchObject({ status: 402 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()

    fetchMock.mockReset()
    fetchMock.mockResolvedValue(risposta(413, {}, 'too_large'))
    await expect(
      uploadBlobBlossomWithRetry(fileDiProva(), SERVER, LOGIN, { precomputedSha256: 'a'.repeat(64), sleep }),
    ).rejects.toMatchObject({ status: 413 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
