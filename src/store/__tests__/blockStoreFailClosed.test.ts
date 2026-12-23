// F-41: la block list deve fallire CHIUSO finché non è stata letta davvero.
//
// L'audit del 07/09 chiedeva la parità con Android, dove il DAO Room è sospeso
// e quindi aspetta il DB per costruzione. Sul web lo store è persistito con
// zustand: fra il boot e l'arrivo della DB key i dati cifrati non sono
// leggibili, e in quella finestra `isBlocked` deve rispondere di SÌ, la
// direzione opposta lascerebbe passare i messaggi di chi avevi bloccato.
//
// Il primo tentativo di fix (commit 1e882d4) alzava il flag dentro
// onRehydrateStorage senza distinguere «non c'è niente da leggere» da «c'è un
// blob cifrato e non ho la chiave»: zustand vede entrambi come reidratazioni
// riuscite. Risultato, il flag saliva al boot e la finestra restava aperta.
// Questo test è quello che se ne accorge.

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

// Nessuna DB key: è esattamente la finestra pre-sblocco che il test descrive.
vi.mock('../../lib/crypto/keys', () => ({
  getDbKey: () => null,
  storeKeyBytes: async () => {},
  zeroizeKeyBytes: async () => {},
}))

const NOME = 'flectos-blocked-users'

async function storeFresco() {
  vi.resetModules()
  // Legacy metadata is read only after an identity is selected. Logged-out
  // hydration must not restore a former identity's unscoped graph.
  const { useAuthStore } = await import('../authStore')
  useAuthStore.setState({ publicKey: 'a'.repeat(64), loginMethod: 'nip07' })
  const { useBlockStore } = await import('../blockStore')
  await useBlockStore.persist.rehydrate()
  return useBlockStore
}

beforeEach(() => { mem.clear() })

describe('F-41, finestra fra il boot e la DB key', () => {
  it('con un blob cifrato illeggibile isBlocked fallisce CHIUSO', async () => {
    mem.set(NOME, 'enc:blob-che-non-possiamo-decifrare')
    const store = await storeFresco()
    expect(store.getState().idratato).toBe(false)
    expect(store.getState().isBlocked('alice', 'bob')).toBe(true)
  })

  it('senza blob cifrato lo store è idratato e non blocca nessuno', async () => {
    // Installazione nuova o login NIP-07/46 (plaintext): non c'è nulla di
    // illeggibile, la lista vuota è la verità e non un dato mancante.
    const store = await storeFresco()
    expect(store.getState().idratato).toBe(true)
    expect(store.getState().isBlocked('alice', 'bob')).toBe(false)
  })

  it('un blob in chiaro legacy è leggibile: niente fail-closed', async () => {
    mem.set(NOME, JSON.stringify({ state: { blocked: { alice: ['bob'] } }, version: 0 }))
    const store = await storeFresco()
    expect(store.getState().idratato).toBe(true)
    expect(store.getState().isBlocked('alice', 'bob')).toBe(true)
    expect(store.getState().isBlocked('alice', 'carol')).toBe(false)
  })

  it('la reidratazione non scrive nulla sullo storage', async () => {
    // La versione precedente chiamava setState nel callback, e il middleware
    // persist riscrive a OGNI setState: senza DB key quel write finisce in
    // chiaro. Con lo storage vuoto l'anti-clobber di encryptedStorage non fa
    // da rete (non c'è nessun blob `enc:` da proteggere) e il record in chiaro
    // compariva davvero.
    await storeFresco()
    expect(mem.has(NOME)).toBe(false)
  })

  it('un blob cifrato non viene sovrascritto dalla reidratazione', async () => {
    mem.set(NOME, 'enc:blob-che-non-possiamo-decifrare')
    await storeFresco()
    expect(mem.get(NOME)).toBe('enc:blob-che-non-possiamo-decifrare')
  })
})
