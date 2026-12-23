// FL-30 (audit 2026-09-21): l'ordine delle operazioni al logout.
//
// Due proprietà, entrambe invisibili a un typecheck:
//  1. la zeroizzazione della chiave va ATTESA — finché non è finita, l'identità che
//     esce è ancora nello slot del worker e gli store cifrati sono ancora idratati.
//     Con `zeroizeKeyBytes().catch(() => {})` il logout si risolveva subito: su un
//     cambio identità veloce, quella finestra è il momento in cui i due account si
//     sovrappongono. Questo test FALLISCE sul codice pre-fix;
//  2. la coda delle scritture rinviate (FL-06) va buttata, e non eseguita: al logout
//     il flag `richiesta` scende, e quella transizione fa partire un flush che, se
//     trovasse qualcosa in coda, scriverebbe in chiaro i dati di chi se ne va.
//
// Mock mirati: il logout tocca mezza applicazione (push, DB, media, TURN, profilo).
// Si sostituiscono i moduli che escono dal perimetro, e si tengono VERI gli store e
// `atRestPolicy`, che sono la cosa sotto test.
import { describe, it, expect, beforeEach, vi } from 'vitest'

const mem = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, v) },
  removeItem: (k: string) => { mem.delete(k) },
  clear: () => { mem.clear() },
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  get length() { return mem.size },
} as Storage

const sess = new Map<string, string>()
;(globalThis as unknown as { sessionStorage: Storage }).sessionStorage = {
  getItem: (k: string) => sess.get(k) ?? null,
  setItem: (k: string, v: string) => { sess.set(k, v) },
  removeItem: (k: string) => { sess.delete(k) },
  clear: () => { sess.clear() },
  key: (i: number) => Array.from(sess.keys())[i] ?? null,
  get length() { return sess.size },
} as Storage

// La zeroizzazione è SOTTO CONTROLLO: non si risolve finché il test non lo dice.
let concludiZeroize: (() => void) | null = null
vi.mock('../../lib/crypto/keys', () => ({
  storeKeyBytes: async () => {},
  zeroizeKeyBytes: () =>
    new Promise<void>((res) => {
      concludiZeroize = () => res()
    }),
}))
vi.mock('../../lib/crypto/dbKeyEvents', () => ({ flushDbKeyReady: () => {} }))
const clearAllDraftsMock = vi.fn(async () => {})
vi.mock('../../lib/db/database', () => ({
  openDbForIdentity: async () => {},
  closeDb: async () => {},
  clearAllDrafts: clearAllDraftsMock,
}))
vi.mock('../../lib/nostr/remoteSigner', () => ({
  restoreBunkerSession: () => {},
  disconnectBunker: () => {},
}))
vi.mock('../../lib/media/mediaCrypto', () => ({ revokeAllDecryptedMedia: () => {} }))
vi.mock('../../lib/push/pushClient', () => ({
  syncPushForActiveIdentity: async () => {},
  deregisterPushFromGateway: async () => {},
}))
vi.mock('../../lib/nostr/profile', () => ({ cancelBackgroundProfileRetries: () => {} }))
vi.mock('../../lib/calls/iceServers', () => ({ clearIceCache: () => {} }))

const attesa = (ms = 10) => new Promise((r) => setTimeout(r, ms))

describe('logout, zeroizzazione e coda', () => {
  beforeEach(() => {
    mem.clear()
    sess.clear()
    concludiZeroize = null
    clearAllDraftsMock.mockClear()
  })

  it('non si risolve finché la zeroizzazione della chiave non è finita (FL-30)', async () => {
    const { useAuthStore } = await import('../authStore')
    let risolto = false
    const p = useAuthStore.getState().logout().then(() => { risolto = true })

    // Si aspetta che il logout ARRIVI alla zeroizzazione (prima c'è l'await della
    // deregistrazione push), poi si verifica che sia ancora in sospeso.
    for (let i = 0; i < 50 && !concludiZeroize; i++) await attesa(2)
    expect(concludiZeroize).not.toBeNull()
    await attesa(20)
    expect(risolto).toBe(false) // sul codice pre-fix era già true

    concludiZeroize!()
    await p
    expect(risolto).toBe(true)
  })

  it('butta la coda delle scritture rinviate senza eseguirla (FL-06)', async () => {
    const { useAuthStore } = await import('../authStore')
    const { deferWrite, deferredWriteCount } = await import('../../lib/db/atRestPolicy')
    let eseguita = false
    deferWrite(async () => { eseguita = true })
    expect(deferredWriteCount()).toBe(1)

    const p = useAuthStore.getState().logout()
    for (let i = 0; i < 50 && !concludiZeroize; i++) await attesa(2)
    concludiZeroize!()
    await p

    expect(deferredWriteCount()).toBe(0)
    expect(eseguita).toBe(false)
    expect(clearAllDraftsMock).toHaveBeenCalledTimes(1)
  })
})
