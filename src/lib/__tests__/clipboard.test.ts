// copyText: Clipboard API quando disponibile, altrimenti fallback execCommand.
// Copre i browser dove navigator.clipboard manca/è bloccato (il bug "copia npub
// funziona su alcuni browser e su altri no"). I test girano in ambiente node
// (nessun jsdom nel progetto) → stubbiamo window/navigator/document con fake.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { copyText } from '../clipboard'

let execResult = true
const execCommand = vi.fn(() => execResult)

function stubDom(opts: { clipboard?: unknown; secure?: boolean }) {
  vi.stubGlobal('navigator', 'clipboard' in opts ? { clipboard: opts.clipboard } : {})
  vi.stubGlobal('window', { isSecureContext: opts.secure ?? true })
  vi.stubGlobal('document', {
    createElement: () => ({ value: '', style: {} as Record<string, string>, setAttribute: () => {}, focus: () => {}, select: () => {}, setSelectionRange: () => {} }),
    body: { appendChild: () => {}, removeChild: () => {} },
    activeElement: null,
    execCommand,
  })
}

beforeEach(() => { execResult = true; execCommand.mockClear() })
afterEach(() => { vi.unstubAllGlobals() })

describe('copyText', () => {
  it('usa la Clipboard API quando disponibile (secure context)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubDom({ clipboard: { writeText }, secure: true })
    expect(await copyText('npub1abc')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('npub1abc')
    expect(execCommand).not.toHaveBeenCalled()
  })

  it('ricade su execCommand se la Clipboard API rifiuta (permesso/focus)', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    stubDom({ clipboard: { writeText }, secure: true })
    expect(await copyText('x')).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
  })

  it('ricade su execCommand se la Clipboard API non esiste', async () => {
    stubDom({}) // niente clipboard
    expect(await copyText('x')).toBe(true)
    expect(execCommand).toHaveBeenCalled()
  })

  it('non usa la Clipboard API fuori da secure context', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubDom({ clipboard: { writeText }, secure: false })
    expect(await copyText('x')).toBe(true) // via fallback
    expect(writeText).not.toHaveBeenCalled()
  })

  it('ritorna false se anche il fallback fallisce', async () => {
    execResult = false
    stubDom({}) // niente clipboard, execCommand → false
    expect(await copyText('x')).toBe(false)
  })
})
