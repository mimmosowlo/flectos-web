// Invariante anti-data-loss #13: planDbKeySource decide dove prendere la DB-key
// at-rest per i login remoti. La regola critica è che una chiave NUOVA si genera
// SOLO quando è provato che non ne esiste già una — altrimenti sovrascrivere quella
// buona rende i dati cifrati at-rest illeggibili per sempre. Questo test blocca la
// regressione (era il bug originale: un fallimento transitorio di signer/escrow
// veniva scambiato per "utente nuovo" e la chiave veniva rigenerata).
import { describe, it, expect } from 'vitest'
import { planDbKeySource } from '../remoteDbKey'

describe('planDbKeySource (#13 anti data-loss)', () => {
  it('blob locale presente e decifrato → usa il locale', () => {
    expect(planDbKeySource(true, true, 'unreachable')).toBe('use-local')
    expect(planDbKeySource(true, true, 'absent')).toBe('use-local')
    expect(planDbKeySource(true, true, 'found')).toBe('use-local')
  })

  it('nessun blob decifrabile ma escrow trovato → recupera dall\'escrow', () => {
    expect(planDbKeySource(false, false, 'found')).toBe('recover-escrow')
    // Anche con blob locale presente ma non decifrato, se l'escrow c'è si recupera.
    expect(planDbKeySource(true, false, 'found')).toBe('recover-escrow')
  })

  it('GENERA solo con assenza provata E nessun blob locale (utente davvero nuovo)', () => {
    expect(planDbKeySource(false, false, 'absent')).toBe('generate')
  })

  // I casi che il bug originale sbagliava: fallimento transitorio scambiato per
  // assenza. Tutti DEVONO abortire, mai generare (mai sovrascrivere).
  it('escrow irraggiungibile → abort, MAI generare', () => {
    expect(planDbKeySource(false, false, 'unreachable')).toBe('abort')
  })

  it('blob locale presente ma non decifrato adesso (signer giù) + escrow assente → abort', () => {
    // Blob esiste = prova che una chiave c'è. Non decifrarlo ora è transitorio:
    // generare sovrascriverebbe la chiave buona. Deve abortire.
    expect(planDbKeySource(true, false, 'absent')).toBe('abort')
  })

  it('blob locale presente ma non decifrato + escrow irraggiungibile → abort', () => {
    expect(planDbKeySource(true, false, 'unreachable')).toBe('abort')
  })
})
