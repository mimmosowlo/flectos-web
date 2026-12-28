import { describe, it, expect, vi, afterEach } from 'vitest'
import { showNonFatalToast } from '../nonFatalToast'

class FakeEl {
  id = ''
  type = ''
  textContent = ''
  style = { cssText: '' }
  attrs = new Map<string, string>()
  children: FakeEl[] = []
  listeners = new Map<string, Array<() => void>>()
  parent: FakeEl | null = null
  setAttribute(k: string, v: string) { this.attrs.set(k, v) }
  append(...nodes: FakeEl[]) {
    for (const n of nodes) {
      n.parent = this
      this.children.push(n)
    }
  }
  appendChild(node: FakeEl) { this.append(node) }
  addEventListener(event: string, cb: () => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb])
  }
  remove() {
    if (!this.parent) return
    this.parent.children = this.parent.children.filter((c) => c !== this)
    this.parent = null
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('showNonFatalToast [UX-17]', () => {
  it('appends an accessible textContent-only alert toast and auto-dismisses without replacing body', () => {
    vi.useFakeTimers()
    const body = new FakeEl()
    const existingApp = new FakeEl()
    existingApp.id = 'root'
    body.appendChild(existingApp)

    vi.stubGlobal('document', {
      body,
      documentElement: { classList: { contains: () => false } },
      createElement: () => new FakeEl(),
      getElementById: (id: string) => body.children.find((c) => c.id === id) ?? null,
    })

    showNonFatalToast('Unhandled error', '<script>alert(1)</script>', 'Close')
    expect(body.children.length).toBe(2)
    const toast = body.children[1]
    expect(toast.attrs.get('role')).toBe('alert')
    expect(toast.children[0].children[1].textContent).toBe('<script>alert(1)</script>')

    // Calling again replaces previous toast instead of flooding
    showNonFatalToast('Unhandled error', 'Second error', 'Close')
    expect(body.children.length).toBe(2)
    expect(body.children[1].children[0].children[1].textContent).toBe('Second error')

    // Auto-dismisses after 6s while keeping #root intact
    vi.advanceTimersByTime(6000)
    expect(body.children).toEqual([existingApp])
  })
})
