import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from 'nostr-tools'
import { pubblicaEventiGruppo, ripubblicaGruppo, messaggiGruppoInCoda, svuotaCodaGruppi, rimuoviDallaCodaGruppi } from '../ritrasmissioneGruppi'

const ev = (id: string) => ({ id, kind: 1059 }) as unknown as Event

beforeEach(() => svuotaCodaGruppi())

describe('coda di uscita dei gruppi', () => {
  it('se parte tutto, in coda non resta niente', async () => {
    expect(await pubblicaEventiGruppo('m', [ev('a'), ev('b')], async () => {})).toBe(true)
    expect(messaggiGruppoInCoda()).toEqual([])
  })

  it('tiene SOLO i wrap rifiutati e li ripubblica identici, senza doppioni per gli altri', async () => {
    const pubblica = vi.fn(async (e: Event) => { if (e.id === 'b') throw new Error('relay giù') })
    expect(await pubblicaEventiGruppo('m', [ev('a'), ev('b'), ev('c')], pubblica)).toBe(false)
    expect(messaggiGruppoInCoda()).toEqual(['m'])
    const riprova = vi.fn(async (_e: Event) => {})
    expect(await ripubblicaGruppo('m', riprova)).toBe(true)
    expect(riprova.mock.calls.map(c => c[0].id)).toEqual(['b'])
    expect(messaggiGruppoInCoda()).toEqual([])
  })

  it('senza coda (pagina ricaricata) lo dice, invece di fingere un successo', async () => {
    expect(await ripubblicaGruppo('sconosciuto', async () => {})).toBeNull()
  })

  it('il logout svuota la coda', async () => {
    await pubblicaEventiGruppo('m', [ev('a')], async () => { throw new Error('x') })
    svuotaCodaGruppi()
    expect(messaggiGruppoInCoda()).toEqual([])
  })

  it('un secondo tentativo mentre il primo è in volo non pubblica e non segna errore', async () => {
    await pubblicaEventiGruppo('m', [ev('a')], async () => { throw new Error('x') })
    let sblocca!: () => void
    const pubblica = vi.fn(() => new Promise<void>((r) => { sblocca = r }))
    const primo = ripubblicaGruppo('m', pubblica)
    expect(await ripubblicaGruppo('m', pubblica)).toBe('inVolo')
    sblocca()
    expect(await primo).toBe(true)
    expect(pubblica).toHaveBeenCalledTimes(1)
  })

  it('un messaggio tolto dalla coda non riparte più', async () => {
    await pubblicaEventiGruppo('m', [ev('a')], async () => { throw new Error('x') })
    rimuoviDallaCodaGruppi('m')
    expect(messaggiGruppoInCoda()).toEqual([])
    expect(await ripubblicaGruppo('m', async () => {})).toBeNull()
  })
})
