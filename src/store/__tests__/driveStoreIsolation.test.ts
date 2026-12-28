import { describe, it, expect, vi, beforeEach } from 'vitest'
import { emptyManifest } from '../../lib/drive/manifest'

const mockLoadManifest = vi.fn()
const mockDeleteFileBlob = vi.fn()
let activeOwner = 'a'.repeat(64)

vi.mock('../authStore', () => ({
  useAuthStore: { getState: () => ({ publicKey: activeOwner, loginMethod: 'nsec' }) },
}))

vi.mock('../../lib/drive/driveService', () => ({
  loadManifest: mockLoadManifest,
  putManifest: vi.fn(async () => 'f'.repeat(64)),
  repointManifest: vi.fn(async () => {}),
  uploadFileBlob: vi.fn(),
  deleteFileBlob: mockDeleteFileBlob,
  driveServer: () => 'https://blossom.example',
  MAX_FILE_BYTES: 1024 * 1024,
  dropResumeStates: () => [],
}))

vi.mock('../../lib/drive/attachments', () => ({
  indexChatAttachments: async (m: unknown) => m,
  purgeExpiredAttachments: async (m: unknown) => m,
}))

const { useDriveStore } = await import('../driveStore')

beforeEach(() => {
  activeOwner = 'a'.repeat(64)
  mockLoadManifest.mockReset()
  mockDeleteFileBlob.mockReset()
  useDriveStore.getState().reset()
})

describe('useDriveStore isolation [SEC-06]', () => {
  it('resets manifest, pointers, flags, and cancels pending GC on reset()', () => {
    useDriveStore.setState({
      manifest: emptyManifest(),
      manifestSha: '1'.repeat(64),
      manifestPrevSha: '2'.repeat(64),
      loaded: true,
      loading: true,
      folder: '/secret',
      loadError: 'invalid',
    })

    useDriveStore.getState().reset()

    const s = useDriveStore.getState()
    expect(s.manifest).toBeNull()
    expect(s.manifestSha).toBeNull()
    expect(s.manifestPrevSha).toBeNull()
    expect(s.loaded).toBe(false)
    expect(s.loading).toBe(false)
    expect(s.folder).toBe('/')
    expect(s.loadError).toBeNull()
    expect(s.undoable).toBeNull()
    expect(mockDeleteFileBlob).not.toHaveBeenCalled()
  })

  it('ignores stale load() results if the active identity changed during await', async () => {
    let resolveLoad!: (v: unknown) => void
    mockLoadManifest.mockImplementationOnce(
      () => new Promise((resolve) => { resolveLoad = resolve }),
    )

    const p = useDriveStore.getState().load()
    activeOwner = 'b'.repeat(64)
    resolveLoad({ ok: true, manifest: emptyManifest(), sha: '3'.repeat(64) })
    await p

    const s = useDriveStore.getState()
    expect(s.manifest).toBeNull()
    expect(s.manifestSha).toBeNull()
    expect(s.loaded).toBe(false)
  })
})
