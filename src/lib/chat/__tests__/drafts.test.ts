import { beforeEach, describe, expect, it, vi } from 'vitest'

const sess = new Map<string, string>()
;(globalThis as unknown as { sessionStorage: Storage }).sessionStorage = {
  getItem: (k: string) => sess.get(k) ?? null,
  setItem: (k: string, v: string) => { sess.set(k, v) },
  removeItem: (k: string) => { sess.delete(k) },
  clear: () => { sess.clear() },
  key: (i: number) => Array.from(sess.keys())[i] ?? null,
  get length() { return sess.size },
} as Storage

const mockDb = new Map<string, string>()
let currentKey: CryptoKey | null = null
const saveDraftMock = vi.fn(async (key: string, text: string) => {
  if (!currentKey) return false
  if (!text) mockDb.delete(key)
  else mockDb.set(key, text)
  return true
})
const getDraftMock = vi.fn(async (key: string) => (currentKey ? (mockDb.get(key) ?? '') : ''))
const getAllDraftsMock = vi.fn(async () => (currentKey ? Object.fromEntries(mockDb.entries()) : {}))
const deleteDraftMock = vi.fn(async (key: string) => { mockDb.delete(key) })

vi.mock('../../crypto/keys', () => ({ getDbKey: () => currentKey }))
vi.mock('../../db/database', () => ({
  getDraft: (k: string) => getDraftMock(k),
  getAllDrafts: () => getAllDraftsMock(),
  saveDraft: (k: string, t: string) => saveDraftMock(k, t),
  deleteDraft: (k: string) => deleteDraftMock(k),
}))

import { clearSessionDrafts, readAllDrafts, readDraft, readSessionDraft, removeSessionDraft, shouldFlushDraft, subscribeDrafts, writeDraft } from '../drafts'

describe('drafts coordinator', () => {
  beforeEach(() => {
    sess.clear()
    mockDb.clear()
    currentKey = null
    saveDraftMock.mockClear()
    getDraftMock.mockClear()
    getAllDraftsMock.mockClear()
    deleteDraftMock.mockClear()
  })

  it('uses sessionStorage only when no at-rest key is available', async () => {
    await writeDraft('peer', 'temp draft')
    expect(saveDraftMock).not.toHaveBeenCalled()
    expect(readSessionDraft('peer')).toBe('temp draft')
    expect(await readDraft('peer')).toBe('temp draft')
    expect(mockDb.size).toBe(0)
  })

  it('persists encrypted draft via saveDraft and removes sessionStorage copy when key is unlocked', async () => {
    currentKey = {} as CryptoKey
    sess.set('draft:peer', 'old copy')
    await writeDraft('peer', 'encrypted draft')
    expect(saveDraftMock).toHaveBeenCalledWith('peer', 'encrypted draft')
    expect(mockDb.get('peer')).toBe('encrypted draft')
    expect(sess.has('draft:peer')).toBe(false)
    expect(await readDraft('peer')).toBe('encrypted draft')
  })

  it('promotes a pre-unlock sessionStorage draft into IndexedDB on readDraft', async () => {
    sess.set('draft:peer', 'typed before unlock')
    mockDb.set('peer', 'older persisted')
    currentKey = {} as CryptoKey
    expect(await readDraft('peer')).toBe('typed before unlock')
    expect(saveDraftMock).toHaveBeenCalledWith('peer', 'typed before unlock')
    expect(mockDb.get('peer')).toBe('typed before unlock')
    expect(sess.has('draft:peer')).toBe(false)
  })

  it('clears both sessionStorage and IndexedDB on empty write and clearSessionDrafts', async () => {
    currentKey = {} as CryptoKey
    sess.set('draft:peer', 'temp')
    sess.set('draft:other', 'keep?')
    sess.set('other:key', 'unrelated')
    mockDb.set('peer', 'saved')
    await writeDraft('peer', '')
    expect(sess.has('draft:peer')).toBe(false)
    expect(deleteDraftMock).toHaveBeenCalledWith('peer')
    expect(mockDb.has('peer')).toBe(false)

    clearSessionDrafts()
    expect(sess.has('draft:other')).toBe(false)
    expect(sess.get('other:key')).toBe('unrelated')
  })

  it('removes a single session draft without touching other keys', () => {
    sess.set('draft:peer', 'drop me')
    sess.set('draft:other', 'keep me')
    sess.set('other:key', 'unrelated')
    removeSessionDraft('peer')
    expect(sess.has('draft:peer')).toBe(false)
    expect(sess.get('draft:other')).toBe('keep me')
    expect(sess.get('other:key')).toBe('unrelated')
  })

  it('guards draft flushes against logout, missing owner and identity switches', () => {
    expect(shouldFlushDraft({ isAuthenticated: false, currentPubkey: 'a', draftOwner: 'a' })).toBe(false)
    expect(shouldFlushDraft({ isAuthenticated: true, currentPubkey: 'a', draftOwner: '' })).toBe(false)
    expect(shouldFlushDraft({ isAuthenticated: true, currentPubkey: 'b', draftOwner: 'a' })).toBe(false)
    expect(shouldFlushDraft({ isAuthenticated: true, currentPubkey: 'a', draftOwner: 'a' })).toBe(true)
  })

  it('reads merged non-empty drafts and notifies subscribers on updates', async () => {
    const onChange = vi.fn()
    const unsub = subscribeDrafts(onChange)
    currentKey = {} as CryptoKey
    mockDb.set('peer', 'saved db draft')
    mockDb.set('blank', '   ')
    sess.set('draft:group:g1', 'session group draft')
    sess.set('draft:peer', 'newer session draft')
    expect(await readAllDrafts()).toEqual({
      peer: 'newer session draft',
      'group:g1': 'session group draft',
    })

    await writeDraft('peer', 'updated')
    removeSessionDraft('group:g1')
    expect(onChange).toHaveBeenCalledTimes(2)
    unsub()
    await writeDraft('peer', '')
    expect(onChange).toHaveBeenCalledTimes(2)
  })
})
