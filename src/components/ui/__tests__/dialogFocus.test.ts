import { describe, expect, it } from 'vitest'
import { createDialogStack, nextFocusTarget } from '../dialogFocus'

describe('nextFocusTarget', () => {
  const items = ['close', 'input', 'cancel', 'confirm']

  it('wraps Tab from the last element to the first', () => {
    expect(nextFocusTarget(items, 'confirm', false)).toBe('close')
  })

  it('wraps Shift+Tab from the first element to the last', () => {
    expect(nextFocusTarget(items, 'close', true)).toBe('confirm')
  })

  it('lets the browser move between inner elements', () => {
    expect(nextFocusTarget(items, 'input', false)).toBeNull()
    expect(nextFocusTarget(items, 'cancel', true)).toBeNull()
  })

  it('enters from the right edge when focus is on the dialog itself or outside', () => {
    expect(nextFocusTarget(items, null, false)).toBe('close')
    expect(nextFocusTarget(items, null, true)).toBe('confirm')
    expect(nextFocusTarget(items, 'page-behind', false)).toBe('close')
  })

  it('does nothing in a dialog without focusable elements', () => {
    expect(nextFocusTarget([], null, false)).toBeNull()
  })

  it('keeps focus on the only element', () => {
    expect(nextFocusTarget(['ok'], 'ok', false)).toBe('ok')
    expect(nextFocusTarget(['ok'], 'ok', true)).toBe('ok')
  })
})

describe('createDialogStack', () => {
  it('lets only the topmost dialog handle keys', () => {
    const s = createDialogStack<string>()
    s.push('chat-info'); s.push('confirm-leave')
    expect(s.isTop('confirm-leave')).toBe(true)
    expect(s.isTop('chat-info')).toBe(false)
    s.remove('confirm-leave')
    expect(s.isTop('chat-info')).toBe(true)
  })

  it('handles a lower dialog closing first', () => {
    const s = createDialogStack<string>()
    s.push('a'); s.push('b')
    s.remove('a')
    expect(s.isTop('b')).toBe(true)
    expect(s.size()).toBe(1)
  })

  it('is empty after everything closes', () => {
    const s = createDialogStack<string>()
    s.push('a'); s.remove('a')
    expect(s.isTop('a')).toBe(false)
    expect(s.size()).toBe(0)
  })
})
