// FL-23: la reazione appartiene a una conversazione, e si vede solo lì.
//
// Il difetto: lo store applicava la reazione per `rumorId`, che è un
// identificatore GLOBALE. Chi conosce l'id di un messaggio di un'altra
// conversazione — e l'id viaggia nei tag `e` di risposte e inoltri — poteva
// reagirvi e comparire dove non è membro. La reazione è autentica: è di chi dice
// di essere. Il problema è il CONTESTO.
//
// Due proprietà da fissare, e sono distinte:
//  1. il contesto di una reazione che ARRIVA è la conversazione, non il mittente
//     (la mia stessa reazione torna come self-copy: mittente = io);
//  2. il filtro al render mostra solo le reazioni di QUEL contesto.
import { describe, it, expect } from 'vitest'
import { contestoDiReazione, contestoDm, contestoGruppo, reazioniNelContesto } from '../contestoReazione'

const MIO = 'a'.repeat(64)
const PEER = 'b'.repeat(64)
const ALTRO = 'c'.repeat(64)

describe('contesto di una reazione che arriva', () => {
  it('in un gruppo è il gruppo', () => {
    expect(contestoDiReazione('gruppo-1', PEER, MIO, MIO)).toBe(contestoGruppo('gruppo-1'))
  })

  it('in un DM da un altro è quella persona', () => {
    expect(contestoDiReazione(undefined, PEER, MIO, MIO)).toBe(contestoDm(PEER))
  })

  it('la mia reazione che torna indietro (self-copy) finisce nella STESSA conversazione', () => {
    // È il caso che una correlazione ingenua sbaglia: mittente = io, quindi
    // `dm:<mittente>` sarebbe `dm:me`, e la mia stessa reazione sparirebbe dopo
    // un reload (quando si ricostruisce dai wrap, non dall'ottimismo locale).
    expect(contestoDiReazione(undefined, MIO, MIO, PEER)).toBe(contestoDm(PEER))
  })

  it('self-copy senza destinatario: si ricade sul mittente, non si indovina', () => {
    // Meglio non mostrare una reazione che mostrarla in una conversazione a caso.
    expect(contestoDiReazione(undefined, MIO, MIO, undefined)).toBe(contestoDm(MIO))
  })

  it('il gruppo vince sul resto: un rumor con tag `g` è di gruppo anche se il mittente sono io', () => {
    expect(contestoDiReazione('g1', MIO, MIO, PEER)).toBe(contestoGruppo('g1'))
  })
})

describe('lettura per contesto', () => {
  /** La forma dello store: rumorId → contesto → { sender: entry }. */
  const perContesto = {
    [contestoDm(PEER)]: { [PEER]: { emoji: '👍', ts: 10 } },
    [contestoDm(ALTRO)]: { [ALTRO]: { emoji: '🔥', ts: 11 } },
    [contestoGruppo('g1')]: { [MIO]: { emoji: '❤️', ts: 12 } },
  }

  it('restituisce solo le reazioni di QUESTO contesto', () => {
    expect(Object.keys(reazioniNelContesto(perContesto, contestoDm(PEER)) ?? {})).toEqual([PEER])
    expect(Object.keys(reazioniNelContesto(perContesto, contestoGruppo('g1')) ?? {})).toEqual([MIO])
  })

  it('la reazione di un\'altra conversazione non è raggiungibile da qui', () => {
    // È il difetto di FL-23 in una riga: stesso id del messaggio, reazione
    // autentica, ma emessa altrove. Il contesto è parte della chiave, quindi non
    // c'è nemmeno un filtro da sbagliare.
    expect(reazioniNelContesto(perContesto, contestoDm(ALTRO))).toEqual({ [ALTRO]: { emoji: '🔥', ts: 11 } })
    expect(reazioniNelContesto({ [contestoDm(ALTRO)]: perContesto[contestoDm(ALTRO)] }, contestoDm(PEER))).toBeUndefined()
  })

  it('nessuna reazione nel contesto → undefined, come prima del fix', () => {
    // La forma attesa da `emojiMap` non cambia: i chiamanti non hanno casi speciali.
    expect(reazioniNelContesto(perContesto, contestoDm('d'.repeat(64)))).toBeUndefined()
    expect(reazioniNelContesto(undefined, contestoDm(PEER))).toBeUndefined()
    expect(reazioniNelContesto({ [contestoDm(PEER)]: {} }, contestoDm(PEER))).toBeUndefined()
  })

  it('due gruppi diversi non si vedono a vicenda', () => {
    const due = {
      [contestoGruppo('g1')]: { [PEER]: { emoji: '👍', ts: 1 } },
      [contestoGruppo('g2')]: { [PEER]: { emoji: '👎', ts: 1 } },
    }
    expect(reazioniNelContesto(due, contestoGruppo('g1'))?.[PEER].emoji).toBe('👍')
    expect(reazioniNelContesto(due, contestoGruppo('g2'))?.[PEER].emoji).toBe('👎')
  })
})
