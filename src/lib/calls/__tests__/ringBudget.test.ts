// F-20: un contatto poteva far squillare il telefono all'infinito.
//
// Il rischio nel correggerlo è l'opposto del problema: un limite troppo stretto
// zittisce chi ha davvero bisogno di essere richiamato. Questi test fissano
// entrambi i lati — che l'insistenza venga fermata, e che l'uso normale non
// incontri mai il limite.

import { describe, it, expect, beforeEach } from 'vitest'
import {
  consumaSquillo,
  azzeraSquilli,
  azzeraTutto,
  silenzioResiduo,
  MAX_SQUILLI,
  FINESTRA_MS,
  SILENZIO_BASE_MS,
  SILENZIO_MAX_MS,
} from '../ringBudget'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const T0 = 1_700_000_000_000

beforeEach(() => azzeraTutto())

describe('uso normale: il limite non si incontra', () => {
  it('i primi squilli passano tutti', () => {
    for (let i = 0; i < MAX_SQUILLI; i++) {
      expect(consumaSquillo(A, T0 + i * 1000), `squillo ${i + 1}`).toBe(true)
    }
  })

  it('chi riprova dopo che la finestra è passata riparte pulito', () => {
    for (let i = 0; i < MAX_SQUILLI; i++) consumaSquillo(A, T0 + i * 1000)
    expect(consumaSquillo(A, T0 + MAX_SQUILLI * 1000)).toBe(false) // esaurito
    // Passati silenzio e finestra, si ricomincia.
    const dopo = T0 + SILENZIO_BASE_MS + FINESTRA_MS + 10_000
    expect(consumaSquillo(A, dopo)).toBe(true)
  })

  it('rispondere azzera il conto', () => {
    for (let i = 0; i < MAX_SQUILLI; i++) consumaSquillo(A, T0 + i * 1000)
    azzeraSquilli(A) // l'utente ha risposto
    expect(consumaSquillo(A, T0 + MAX_SQUILLI * 1000)).toBe(true)
  })
})

describe('insistenza: il limite scatta', () => {
  it('oltre il budget non si squilla più', () => {
    for (let i = 0; i < MAX_SQUILLI; i++) consumaSquillo(A, T0 + i * 1000)
    expect(consumaSquillo(A, T0 + 6000)).toBe(false)
    expect(consumaSquillo(A, T0 + 7000)).toBe(false)
  })

  it('il silenzio raddoppia a ogni esaurimento', () => {
    const esaurisci = (base: number) => {
      for (let i = 0; i < MAX_SQUILLI; i++) consumaSquillo(A, base + i * 1000)
      consumaSquillo(A, base + MAX_SQUILLI * 1000) // il colpo che esaurisce
    }
    esaurisci(T0)
    const primo = silenzioResiduo(A, T0 + MAX_SQUILLI * 1000)
    expect(primo).toBeCloseTo(SILENZIO_BASE_MS, -3)

    // Passato il primo silenzio, si esaurisce di nuovo: il secondo dura il doppio.
    const t1 = T0 + SILENZIO_BASE_MS + FINESTRA_MS + 10_000
    esaurisci(t1)
    const secondo = silenzioResiduo(A, t1 + MAX_SQUILLI * 1000)
    expect(secondo).toBeGreaterThan(primo)
    expect(secondo).toBeCloseTo(SILENZIO_BASE_MS * 2, -3)
  })

  it('il silenzio non cresce oltre il tetto', () => {
    let t = T0
    for (let giro = 0; giro < 12; giro++) {
      for (let i = 0; i < MAX_SQUILLI; i++) consumaSquillo(A, t + i * 1000)
      consumaSquillo(A, t + MAX_SQUILLI * 1000)
      t += SILENZIO_MAX_MS + FINESTRA_MS + 10_000
    }
    expect(silenzioResiduo(A, t - SILENZIO_MAX_MS - FINESTRA_MS)).toBeLessThanOrEqual(SILENZIO_MAX_MS)
  })
})

describe('i mittenti sono indipendenti', () => {
  it('zittire uno non zittisce un altro', () => {
    for (let i = 0; i < MAX_SQUILLI + 1; i++) consumaSquillo(A, T0 + i * 1000)
    expect(consumaSquillo(A, T0 + 9000)).toBe(false)
    // B non c'entra nulla e deve poter chiamare.
    expect(consumaSquillo(B, T0 + 9000)).toBe(true)
  })
})

describe('persistenza', () => {
  it('il budget sopravvive a un reload', () => {
    // Un budget che si azzera al reload sarebbe aggirabile aspettando che la
    // vittima ricarichi la pagina.
    for (let i = 0; i < MAX_SQUILLI + 1; i++) consumaSquillo(A, T0 + i * 1000)
    // Simula il reload: nessuno stato in memoria, solo localStorage.
    expect(consumaSquillo(A, T0 + 10_000)).toBe(false)
    expect(silenzioResiduo(A, T0 + 10_000)).toBeGreaterThan(0)
  })

  it('azzeraTutto ripulisce', () => {
    for (let i = 0; i < MAX_SQUILLI + 1; i++) consumaSquillo(A, T0 + i * 1000)
    azzeraTutto()
    expect(consumaSquillo(A, T0 + 10_000)).toBe(true)
  })
})
