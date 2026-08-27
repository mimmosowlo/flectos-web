import { describe, it, expect, beforeEach } from 'vitest'
import { useHiddenMessagesStore } from '../hiddenMessagesStore'

const ME = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)

describe('hiddenMessagesStore', () => {
  beforeEach(() => {
    useHiddenMessagesStore.setState({ hidden: {} })
  })

  it('un id nascosto risulta nascosto', () => {
    const s = useHiddenMessagesStore.getState()
    s.hide(ME, 'msg1')
    expect(useHiddenMessagesStore.getState().isHidden(ME, 'msg1')).toBe(true)
  })

  it('un id mai nascosto non risulta nascosto', () => {
    expect(useHiddenMessagesStore.getState().isHidden(ME, 'msg1')).toBe(false)
  })

  // Lo storage è condiviso fra le identità del device: nascondere un messaggio in
  // una non deve nasconderlo in un'altra.
  it('lo scoping è per identità', () => {
    useHiddenMessagesStore.getState().hide(ME, 'msg1')
    expect(useHiddenMessagesStore.getState().isHidden(OTHER, 'msg1')).toBe(false)
  })

  it('nascondere due volte lo stesso id non duplica', () => {
    const s = useHiddenMessagesStore.getState()
    s.hide(ME, 'msg1')
    useHiddenMessagesStore.getState().hide(ME, 'msg1')
    expect(useHiddenMessagesStore.getState().hidden[ME]).toEqual(['msg1'])
  })

  // Oltre il tetto si scartano i piu' vecchi: un tombstone perso significa "un
  // messaggio molto vecchio potrebbe riapparire", non una perdita di dati.
  it('oltre il tetto tiene i piu' + "'" + ' recenti', () => {
    for (let i = 0; i < 2100; i++) useHiddenMessagesStore.getState().hide(ME, `m${i}`)
    const kept = useHiddenMessagesStore.getState().hidden[ME]
    expect(kept.length).toBe(2000)
    expect(useHiddenMessagesStore.getState().isHidden(ME, 'm2099')).toBe(true)
    expect(useHiddenMessagesStore.getState().isHidden(ME, 'm0')).toBe(false)
  })
})
