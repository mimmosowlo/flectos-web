import { describe, it, expect, beforeEach, vi } from 'vitest'

// Lo store e' persistito e cifrato: nei test si sostituisce lo storage con la
// memoria, altrimenti zustand/persist va in unhandled rejection senza DB-key.
vi.mock('../../lib/crypto/encryptedStorage', () => ({
  createEncryptedStorage: () => {
    const m = new Map<string, string>()
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    }
  },
}))
vi.mock('../../lib/crypto/dbKeyEvents', () => ({ registerRehydrate: () => {} }))

import { useIdentityChangeStore } from '../identityChangeStore'

const PK = 'a'.repeat(64)

describe('cambi di identità in sospeso', () => {
  beforeEach(() => useIdentityChangeStore.setState({ pending: {} }))

  it('segnala e restituisce il cambio', () => {
    useIdentityChangeStore.getState().segnala(PK, [{ campo: 'nome', prima: 'Alice', dopo: 'Bob' }], 100)
    expect(useIdentityChangeStore.getState().get(PK)).toMatchObject({
      quando: 100,
      cambi: [{ campo: 'nome', prima: 'Alice', dopo: 'Bob' }],
    })
  })

  it('un elenco vuoto non crea un avviso', () => {
    useIdentityChangeStore.getState().segnala(PK, [], 100)
    expect(useIdentityChangeStore.getState().get(PK)).toBeNull()
  })

  it('a un secondo cambio tiene il PRIMO valore di partenza', () => {
    // E' il punto: cambiare nome tre volte non deve poter seppellire il valore
    // originale sotto l'ultimo passaggio. All'utente serve sapere da cosa e'
    // partito, non l'ultima tappa.
    const st = useIdentityChangeStore.getState()
    st.segnala(PK, [{ campo: 'nome', prima: 'Alice', dopo: 'Bob' }], 100)
    st.segnala(PK, [{ campo: 'nome', prima: 'Bob', dopo: 'Carla' }], 200)
    expect(useIdentityChangeStore.getState().get(PK)).toMatchObject({
      quando: 200,
      cambi: [{ campo: 'nome', prima: 'Alice', dopo: 'Carla' }],
    })
  })

  it('un campo cambiato prima e non toccato dopo resta nell\'avviso', () => {
    const st = useIdentityChangeStore.getState()
    st.segnala(PK, [{ campo: 'foto', prima: 'x', dopo: 'y' }], 100)
    st.segnala(PK, [{ campo: 'nome', prima: 'Alice', dopo: 'Bob' }], 200)
    const campi = useIdentityChangeStore.getState().get(PK)!.cambi.map((c) => c.campo).sort()
    expect(campi).toEqual(['foto', 'nome'])
  })

  it('riconoscere lo cancella, e non tocca gli altri contatti', () => {
    const ALTRO = 'b'.repeat(64)
    const st = useIdentityChangeStore.getState()
    st.segnala(PK, [{ campo: 'nome', prima: 'Alice', dopo: 'Bob' }], 100)
    st.segnala(ALTRO, [{ campo: 'nome', prima: 'Dario', dopo: 'Enzo' }], 100)
    useIdentityChangeStore.getState().riconosci(PK)
    expect(useIdentityChangeStore.getState().get(PK)).toBeNull()
    expect(useIdentityChangeStore.getState().get(ALTRO)).not.toBeNull()
  })
})
