// FL-22 (audit 2026-09-21): la baseline anti-rollback deve fallire CHIUSA.
//
// `replaceableSyncStore` tiene, per chiave, il `created_at` dell'ultima versione
// applicata: è ciò che impedisce a un relay di ri-servire una versione vecchia e
// far "rientrare" un membro rimosso, un blocco annullato, un contatto cancellato.
// Persiste su storage cifrato at-rest, quindi fra il boot e l'arrivo della DB key
// il blob non è leggibile e zustand reidrata con `applied = {}` — che è
// indistinguibile da "non ho mai applicato nulla". Con la baseline vuota
// `shouldApplyReplaceable(undefined, x)` è vero per qualunque x: la protezione
// sparisce proprio al riavvio, quando i relay ri-consegnano la storia.
//
// Stesso schema di `blockStoreFailClosed.test.ts` (F-41): si guarda la differenza
// fra "non c'è niente da leggere" e "c'è un blob cifrato e non ho la chiave".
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

// La chiave at-rest è sotto controllo del test: null = finestra pre-sblocco.
let chiavePronta = false
vi.mock('../../lib/crypto/keys', () => ({
  getDbKey: () => (chiavePronta ? ({ type: 'secret' } as unknown as CryptoKey) : null),
  storeKeyBytes: async () => {},
  zeroizeKeyBytes: async () => {},
  setDbKeyFromRawHex: async () => {},
}))

// Con la chiave "pronta" i blob cifrati non sono decifrabili davvero in questo
// test (non c'è WebCrypto state): serve solo la distinzione letta/illeggibile, e
// `getItem` risponde null su decrypt fallito. Per la baseline vera si usa un blob
// in CHIARO legacy, che è il caso in cui il contenuto è leggibile senza chiave.
const NOME = 'flectos-replaceable-sync'

async function storeFresco() {
  vi.resetModules()
  const { useReplaceableSyncStore } = await import('../replaceableSyncStore')
  await useReplaceableSyncStore.persist.rehydrate()
  return useReplaceableSyncStore
}

beforeEach(() => {
  mem.clear()
  chiavePronta = false
})

describe('FL-22, baseline ignota: si rifiuta invece di applicare', () => {
  it('con un blob cifrato illeggibile shouldApply dice NO anche per una versione nuova', async () => {
    mem.set(NOME, 'enc:blob-che-non-possiamo-decifrare')
    const store = await storeFresco()
    // Pre-fix: baseline vuota -> `shouldApplyReplaceable(undefined, 100)` è vero ->
    // la versione veniva applicata, cioè il rollback era possibile.
    expect(store.getState().shouldApply('g1:39101', 100)).toBe(false)
    expect(store.getState().shouldApply('g1:39101', 999_999_999)).toBe(false)
  })

  it('con la baseline ignota markApplied non scrive', async () => {
    mem.set(NOME, 'enc:blob-che-non-possiamo-decifrare')
    const store = await storeFresco()
    store.getState().markApplied('g1:39101', 100)
    expect(store.getState().applied['g1:39101']).toBeUndefined()
  })

  it('senza blob cifrato la baseline vuota è la VERITÀ: si applica', async () => {
    // Installazione nuova (o login in chiaro): non c'è nulla di illeggibile, e
    // rifiutare significherebbe non sincronizzare mai più niente.
    const store = await storeFresco()
    expect(store.getState().shouldApply('g1:39101', 100)).toBe(true)
  })

  it('con una baseline in chiaro (legacy o non cifrata) vale la regola normale', async () => {
    mem.set(NOME, JSON.stringify({ state: { applied: { 'g1:39101': 100 } }, version: 0 }))
    const store = await storeFresco()
    expect(store.getState().shouldApply('g1:39101', 100)).toBe(false) // stessa versione: no
    expect(store.getState().shouldApply('g1:39101', 99)).toBe(false)  // più vecchia: no
    expect(store.getState().shouldApply('g1:39101', 101)).toBe(true)  // più nuova: sì
  })
})
