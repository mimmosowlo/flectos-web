import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

// Execute the real React effect body with a controllable DB completion. This
// covers the interval before React processes an account switch and its cleanup.
for (const component of ['ChatWindow', 'GroupChatWindow']) {
  it(`${component}: ignores old-owner history before cleanup and binds reload to owner`, async () => {
    const source = readFileSync(`src/components/chat/${component}.tsx`, 'utf8')
    const read = source.indexOf('    getMessagesByConversation(')
    const start = source.lastIndexOf('  useEffect(() => {', read)
    const end = source.indexOf('// eslint-disable-line', read)
    const effect = source.slice(start, end)
    let resolve!: (rows: unknown[]) => void
    const pending = new Promise<unknown[]>(done => { resolve = done })
    let owner = 'A', cleanup = () => {}
    let deps: unknown[] = []
    const setGroupMessages = vi.fn(), addMessage = vi.fn(), setLoading = vi.fn()
    const scope = { publicKey: 'A', groupId: 'same-id', contactPubkey: 'same-id', messages: {},
      useAuthStore: { getState: () => ({ publicKey: owner }) },
      useEffect: (body: () => () => void, dependencies: unknown[]) => { cleanup = body(); deps = dependencies },
      getMessagesByConversation: () => pending, setGroupMessages, addMessage, setLoading }
    new Function('scope', `with(scope){${ts.transpileModule(effect, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText}}`)(scope)
    expect(deps).toEqual(['same-id', 'A'])
    owner = 'B'
    resolve([{ id: 'A-private-history' }])
    await pending; await Promise.resolve()
    expect(setGroupMessages).not.toHaveBeenCalled()
    expect(addMessage).not.toHaveBeenCalled()
    expect(setLoading).not.toHaveBeenCalledWith(false)
    cleanup()
  })

  it(`${component}: ignores history for a component that was already cleaned up`, async () => {
    const source = readFileSync(`src/components/chat/${component}.tsx`, 'utf8')
    const read = source.indexOf('    getMessagesByConversation(')
    const effect = source.slice(source.lastIndexOf('  useEffect(() => {', read), source.indexOf('// eslint-disable-line', read))
    let resolve!: (rows: unknown[]) => void
    const pending = new Promise<unknown[]>(done => { resolve = done })
    let cleanup = () => {}
    const setGroupMessages = vi.fn(), addMessage = vi.fn()
    const scope = { publicKey: 'A', groupId: 'same-id', contactPubkey: 'same-id', messages: {},
      useAuthStore: { getState: () => ({ publicKey: 'A' }) },
      useEffect: (body: () => () => void) => { cleanup = body() },
      getMessagesByConversation: () => pending, setGroupMessages, addMessage, setLoading: vi.fn() }
    new Function('scope', `with(scope){${ts.transpileModule(effect, {compilerOptions: {target: ts.ScriptTarget.ES2022}}).outputText}}`)(scope)
    cleanup()
    resolve([{ id: 'old-conversation-history' }])
    await pending; await Promise.resolve()
    expect(setGroupMessages).not.toHaveBeenCalled()
    expect(addMessage).not.toHaveBeenCalled()
  })
}
