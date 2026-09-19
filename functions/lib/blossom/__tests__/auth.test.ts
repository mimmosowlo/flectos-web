// L'auth Blossom è la porta di upload/delete: un buco qui = chiunque scrive/
// cancella. I test firmano eventi kind:24242 REALI (stesso path del client) e
// coprono firma, expiration, verb e binding al blob via tag `x`.
import { describe, it, expect } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { verifyBlossomAuth } from '../auth'
import { CODICI } from '../../codici'

const NOW = 1_700_000_000
const XHASH = 'a'.repeat(64)

function authHeader(opts: {
  sk?: Uint8Array
  verb?: string
  x?: string | null
  expiration?: number | null
  kind?: number
}): string {
  const sk = opts.sk ?? generateSecretKey()
  const tags: string[][] = []
  if (opts.verb !== undefined) tags.push(['t', opts.verb])
  else tags.push(['t', 'upload'])
  if (opts.x !== null) tags.push(['x', opts.x ?? XHASH])
  if (opts.expiration !== null) tags.push(['expiration', String(opts.expiration ?? NOW + 3600)])
  const ev = finalizeEvent({ kind: opts.kind ?? 24242, content: 'test', created_at: NOW, tags }, sk)
  return `Nostr ${btoa(JSON.stringify(ev))}`
}

describe('verifyBlossomAuth, successo', () => {
  it('upload valido: firma + expiration + x → ok, pubkey corretta', () => {
    const sk = generateSecretKey()
    const r = verifyBlossomAuth(authHeader({ sk, verb: 'upload', x: XHASH }), { verb: 'upload', now: NOW, blobHash: XHASH })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.pubkey).toBe(getPublicKey(sk))
  })
  it('x tag case-insensitive', () => {
    const r = verifyBlossomAuth(authHeader({ x: XHASH.toUpperCase() }), { verb: 'upload', now: NOW, blobHash: XHASH })
    expect(r.ok).toBe(true)
  })
  it('verb list senza blobHash: nessun check su x', () => {
    const r = verifyBlossomAuth(authHeader({ verb: 'list', x: null }), { verb: 'list', now: NOW })
    expect(r.ok).toBe(true)
  })
})

describe('verifyBlossomAuth, rifiuti', () => {
  it('header assente', () => {
    expect(verifyBlossomAuth(null, { verb: 'upload', now: NOW }).ok).toBe(false)
  })
  it('header malformato', () => {
    const r = verifyBlossomAuth('Bearer xyz', { verb: 'upload', now: NOW })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_MALFORMED })
  })
  it('base64 non valido', () => {
    const r = verifyBlossomAuth('Nostr @@@notbase64@@@', { verb: 'upload', now: NOW })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_EVENT_UNDECODABLE })
  })
  it('kind sbagliato', () => {
    const r = verifyBlossomAuth(authHeader({ kind: 27235 }), { verb: 'upload', now: NOW, blobHash: XHASH })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_BAD_KIND, dettaglio: '24242' })
  })
  it('firma manomessa → bad_signature', () => {
    // Prende un header valido e corrompe un carattere del payload base64.
    const h = authHeader({ verb: 'upload' })
    const b64 = h.slice('Nostr '.length)
    const ev = JSON.parse(atob(b64))
    ev.sig = ev.sig.replace(/^./, (c: string) => (c === 'a' ? 'b' : 'a'))
    const tampered = `Nostr ${btoa(JSON.stringify(ev))}`
    expect(verifyBlossomAuth(tampered, { verb: 'upload', now: NOW, blobHash: XHASH })).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_BAD_SIGNATURE })
  })
  it('expiration mancante', () => {
    const r = verifyBlossomAuth(authHeader({ expiration: null }), { verb: 'upload', now: NOW, blobHash: XHASH })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_MISSING_EXPIRATION })
  })
  it('expiration scaduta (<= now)', () => {
    const r = verifyBlossomAuth(authHeader({ expiration: NOW - 1 }), { verb: 'upload', now: NOW, blobHash: XHASH })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_EXPIRED })
  })
  it('verb non combacia col tag t', () => {
    const r = verifyBlossomAuth(authHeader({ verb: 'upload' }), { verb: 'delete', now: NOW, blobHash: XHASH })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_VERB_MISMATCH, dettaglio: 'delete' })
  })
  it('x non combacia con il blob richiesto', () => {
    const r = verifyBlossomAuth(authHeader({ x: 'b'.repeat(64) }), { verb: 'upload', now: NOW, blobHash: XHASH })
    expect(r).toMatchObject({ ok: false, code: CODICI.BLOSSOM_AUTH_BLOB_MISMATCH })
  })
})
