// La versione di una nuova chiave di gruppo deve essere DAVVERO nuova.
//
// Il difetto: `_rotateKey` calcolava `version = (group.keyVersion ?? 1) + 1`, e
// `group.keyVersion` lo aggiornavano i chiamanti con `updateGroup`, che scrive
// solo nello store in memoria, non su Dexie. Dopo un reload il campo tornava al
// valore persistito e la rotazione successiva rigenerava una versione GIÀ
// ESISTENTE. Il ricevente la rifiutava come `duplicate-version` (giustamente), e
// la rotazione non arrivava a nessuno: nessun errore, nessun segnale, e il
// gruppo restava sulla chiave vecchia, cioè chi era stato rimosso continuava a
// leggere.
//
// Qui si fissa la regola che rende impossibile il disaccordo: la versione nuova
// si deriva dalle chiavi MEMORIZZATE, la stessa fonte che il ricevente usa per
// giudicare (`knownKeyVersions` in evaluateIncomingGroupKey).

import { describe, it, expect } from 'vitest'
import { evaluateIncomingGroupKey } from '../groupKeyTrust'

/** La regola applicata da _rotateKey, isolata: nuova = max(memorizzate) + 1. */
function prossimaVersione(memorizzate: number[], campoSulGruppo?: number): number {
  const massima = memorizzate.reduce((max, v) => Math.max(max, v), campoSulGruppo ?? 1)
  return massima + 1
}

const ADMIN = 'a'.repeat(64)
const CHIAVE = 'b'.repeat(64)

function statoLocale(versioniNote: number[]) {
  return { groupExists: true, groupType: 'large' as const, groupConfirmed: true, senderIsAdmin: true, knownKeyVersions: versioniNote }
}

describe('versione della chiave ruotata', () => {
  it('supera sempre la massima memorizzata', () => {
    expect(prossimaVersione([1])).toBe(2)
    expect(prossimaVersione([1, 2, 3])).toBe(4)
    expect(prossimaVersione([1, 5])).toBe(6) // buchi: conta il massimo, non il numero
  })

  it('ignora un campo sul gruppo rimasto indietro, era il bug', () => {
    // Scenario reale: tre rotazioni fatte, poi un reload. `group.keyVersion`
    // torna a 1 perché non è mai stato persistito. Con la vecchia formula la
    // nuova versione sarebbe stata 2, cioè un duplicato.
    const memorizzate = [1, 2, 3]
    expect(prossimaVersione(memorizzate, 1)).toBe(4)
    expect(prossimaVersione(memorizzate, undefined)).toBe(4)
  })

  it('il campo sul gruppo può solo alzare la versione, mai abbassarla', () => {
    // Se per qualche motivo il record del gruppo fosse AVANTI rispetto alle
    // chiavi memorizzate, si prende comunque il valore più alto: una versione
    // troppo bassa verrebbe rifiutata, una troppo alta no.
    expect(prossimaVersione([1], 7)).toBe(8)
  })
})

describe('la versione prodotta viene ACCETTATA dal ricevente', () => {
  // È il punto dell'intera correzione: le due parti devono usare la stessa
  // fonte di verità, altrimenti la rotazione fallisce in silenzio.
  const casi: number[][] = [[1], [1, 2, 3], [1, 5], [2, 4, 9]]

  it.each(casi)('con versioni note %j', (...versioni) => {
    const note = versioni as number[]
    const nuova = prossimaVersione(note)
    const esito = evaluateIncomingGroupKey(
      { groupId: 'g', keyHex: CHIAVE, keyVersion: nuova },
      ADMIN,
      statoLocale(note),
    )
    expect(esito.outcome, `versione ${nuova} su ${JSON.stringify(note)}`).toBe('accept')
  })

  it('la versione che generava la VECCHIA formula viene rifiutata', () => {
    // Prova che il bug era reale: dopo tre rotazioni e un reload la vecchia
    // formula produceva 2, e il ricevente lo scartava come duplicato.
    const note = [1, 2, 3]
    const vecchiaFormula = (1 /* group.keyVersion dopo il reload */) + 1
    const esito = evaluateIncomingGroupKey(
      { groupId: 'g', keyHex: CHIAVE, keyVersion: vecchiaFormula },
      ADMIN,
      statoLocale(note),
    )
    expect(esito.outcome).toBe('reject')
    expect(esito.outcome === 'reject' && esito.reason).toBe('duplicate-version')
  })
})
