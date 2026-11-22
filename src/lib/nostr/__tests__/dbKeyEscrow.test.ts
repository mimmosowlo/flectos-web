// FL-09: la chiave canonica at-rest/backup non deve poter essere rollbackata da
// un relay ostile. Il relay piu' veloce (o disallineato) non deve decidere: fra
// gli eventi escrow vince il created_at MASSIMO. La regola vive in
// `pickNewestEscrow`, funzione pura e esportata, cosi' si testa senza relay.
//
// Qui si fissano le quattro cose richieste:
//  - primo evento vecchio + secondo piu' nuovo -> vince il piu' nuovo;
//  - EOSE senza eventi -> absent (assenza PROVATA, l'unico caso in cui si genera);
//  - timeout con un solo evento -> si usa quello e lo stato segnala il timeout;
//  - escrow piu' vecchio di quello gia' in uso -> rifiutato (stale).
import { describe, it, expect } from 'vitest'
import { pickNewestEscrow } from '../dbKeyEscrow'

const VECCHIO = { content: 'ct-vecchio', created_at: 1_000 }
const NUOVO = { content: 'ct-nuovo', created_at: 2_000 }

describe('pickNewestEscrow (FL-09)', () => {
  it('vince il created_at massimo, non il primo arrivato', () => {
    // L'ordine nell'array simula l'ordine di arrivo: il primo e' il piu' vecchio.
    expect(pickNewestEscrow([VECCHIO, NUOVO], false)).toEqual({
      status: 'found',
      ct: 'ct-nuovo',
      createdAt: 2_000,
      timedOut: false,
    })
    // E anche al contrario: il piu' nuovo vince comunque.
    expect(pickNewestEscrow([NUOVO, VECCHIO], false)).toEqual({
      status: 'found',
      ct: 'ct-nuovo',
      createdAt: 2_000,
      timedOut: false,
    })
  })

  it('EOSE senza eventi -> absent', () => {
    expect(pickNewestEscrow([], false)).toEqual({ status: 'absent' })
  })

  it('timeout con un solo evento -> si usa quello e lo stato segnala il timeout', () => {
    expect(pickNewestEscrow([VECCHIO], true)).toEqual({
      status: 'found',
      ct: 'ct-vecchio',
      createdAt: 1_000,
      timedOut: true,
    })
  })

  it('timeout senza eventi -> unreachable, mai absent', () => {
    // Distinzione che regge l'invariante #13: senza EOSE non si prova l'assenza,
    // quindi non si genera una chiave nuova.
    expect(pickNewestEscrow([], true)).toEqual({ status: 'unreachable' })
  })

  it('escrow piu vecchio di quello in uso -> rifiutato', () => {
    // Pavimento = created_at 2000 (escrow adottato in sessione). Il piu' nuovo
    // dei relay e' 1000: un rollback, e non va adottato.
    expect(pickNewestEscrow([VECCHIO], false, 2_000)).toEqual({ status: 'stale', createdAt: 1_000 })
    // Se pero' fra gli eventi c'e' quello in uso o uno successivo, si adotta.
    expect(pickNewestEscrow([VECCHIO, NUOVO], false, 2_000)).toEqual({
      status: 'found',
      ct: 'ct-nuovo',
      createdAt: 2_000,
      timedOut: false,
    })
  })

  it('lo stesso escrow riletto non e stale (confronto stretto)', () => {
    // Rileggere l'escrow gia' in uso (stesso created_at) deve restare possibile:
    // altrimenti ogni fetch successivo al primo fallirebbe.
    expect(pickNewestEscrow([NUOVO], false, 2_000)).toMatchObject({ status: 'found', ct: 'ct-nuovo' })
  })

  it('ignora eventi senza content o con created_at non finito', () => {
    expect(
      pickNewestEscrow(
        [
          { content: '', created_at: 9_999 },
          { content: 'ct', created_at: Number.NaN },
        ],
        false,
      ),
    ).toEqual({ status: 'absent' })
  })
})
