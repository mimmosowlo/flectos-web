// verifyNip05 — copertura della distinzione fra "il server ha detto no" (false,
// definitivo) e "il server è temporaneamente fuori uso" (null, da ritentare).
//
// Il bug era: 5xx e 429 venivano trattati come false → la cache profilo
// marcava il contatto come "non verificato" per 24h dopo un singolo picco di
// carico sul server NIP-05. Con la distinzione in null/false, lo stato
// `nip05Verified` resta `undefined` per 5xx/429, e il backfill di
// verifyPendingNip05 lo riprova alla prossima occasione.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { verifyNip05 } from '../nip05'

const HEX = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d'
const NIP05 = 'alice@example.com'

afterEach(() => vi.unstubAllGlobals())

function stubResponse(status: number, body: unknown = '') {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => typeof body === 'string' ? body : JSON.stringify(body),
  }) as Response))
}

describe('verifyNip05 — esito del server', () => {
  it('200 con name che matcha → true', async () => {
    stubResponse(200, { names: { alice: HEX } })
    expect(await verifyNip05(NIP05, HEX)).toBe(true)
  })

  it('200 con name che NON matcha → false (definitivo)', async () => {
    stubResponse(200, { names: { alice: '0'.repeat(64) } })
    expect(await verifyNip05(NIP05, HEX)).toBe(false)
  })

  it('200 con name assente → false (definitivo)', async () => {
    stubResponse(200, { names: { bob: HEX } })
    expect(await verifyNip05(NIP05, HEX)).toBe(false)
  })

  it('200 con JSON malformato → null (non sappiamo: il body è arrivato ma illeggibile)', async () => {
    // Un 200 con body non-JSON è un server rotto: come per 5xx/429, non
    // possiamo dire nulla sul name. Il JSON.parse lancia e cade nel catch
    // che ritorna null. Volutamente NON false: marcare come "non verificato
    // definitivo" un server che ha solo bug nel serializer sarebbe la stessa
    // trappola del fix 5xx.
    stubResponse(200, 'non sono json')
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('404 → false (definitivo: name non trovato)', async () => {
    stubResponse(404)
    expect(await verifyNip05(NIP05, HEX)).toBe(false)
  })

  it('403 → false (definitivo: il server rifiuta la richiesta)', async () => {
    stubResponse(403)
    expect(await verifyNip05(NIP05, HEX)).toBe(false)
  })

  it('400 → false (definitivo: richiesta malformata, retry non cambierà)', async () => {
    stubResponse(400)
    expect(await verifyNip05(NIP05, HEX)).toBe(false)
  })

  // Il fix vero: 5xx e 429 PRIMA erano trattati come false. Vedi il commento
  // sopra verifyNip05 per il razionale.
  it('429 (rate-limited) → null (NON definitivo: il server è sovraccarico)', async () => {
    stubResponse(429)
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('500 → null (NON definitivo: errore server temporaneo)', async () => {
    stubResponse(500)
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('502 → null (NON definitivo: bad gateway)', async () => {
    stubResponse(502)
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('503 → null (NON definitivo: service unavailable)', async () => {
    stubResponse(503)
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('504 → null (NON definitivo: gateway timeout)', async () => {
    stubResponse(504)
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('rete assente (fetch rifiuta) → null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    expect(await verifyNip05(NIP05, HEX)).toBeNull()
  })

  it('formato nip05 invalido → false senza fetchare', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await verifyNip05('BOH!', HEX)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('pubkey hex invalida → false senza fetchare', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await verifyNip05(NIP05, 'non-hex')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
