import { describe, it, expect, beforeEach, vi } from 'vitest'

const zeroizeMock = vi.fn(async () => {})
const revokeAllMock = vi.fn(() => {})
const storeKeyBytesMock = vi.fn(async () => {})

vi.mock('../../../lib/crypto/keys', () => ({
  zeroizeKeyBytes: zeroizeMock,
  storeKeyBytes: storeKeyBytesMock,
  adoptStoredKey: vi.fn(async () => {}),
}))

vi.mock('../../../lib/media/mediaCrypto', () => ({
  revokeAllDecryptedMedia: revokeAllMock,
}))

vi.mock('../../../lib/db/database', () => ({
  openDbForIdentity: vi.fn(async () => {}),
  closeDb: vi.fn(async () => {}),
  clearAllDrafts: vi.fn(async () => {}),
}))

import { useDesktopLockStore } from '../../../store/desktopLockStore'
import { useAuthStore } from '../../../store/authStore'

describe('Desktop lock gate [SEC-16]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useDesktopLockStore.getState().resetForTest('browser')
    useAuthStore.setState({
      publicKey: 'a'.repeat(64),
      loginMethod: 'nsec',
      isAuthenticated: true,
      needsPrivateKey: false,
      hasKey: true,
    })
  })

  it('defaults to browser phase when Electron bridge is absent', () => {
    expect(useDesktopLockStore.getState().phase).toBe('browser')
  })

  it('transitions initializing -> locked -> unlocked -> locked and zeroizes worker key', async () => {
    const lock = useDesktopLockStore.getState()
    lock.setPhase('initializing')
    expect(useDesktopLockStore.getState().phase).toBe('initializing')

    lock.syncFromBridge(true)
    expect(useDesktopLockStore.getState().phase).toBe('locked')

    await useAuthStore.getState().suspendKeyForLock()
    expect(zeroizeMock).toHaveBeenCalledTimes(1)
    expect(revokeAllMock).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().isAuthenticated).toBe(true)
    expect(useAuthStore.getState().needsPrivateKey).toBe(true)
    expect(useAuthStore.getState().hasKey).toBe(false)

    // Unlock allows restorePrivateKey to proceed
    lock.syncFromBridge(false)
    expect(useDesktopLockStore.getState().phase).toBe('unlocked')
    await useAuthStore.getState().restorePrivateKey('b'.repeat(64))
    expect(storeKeyBytesMock).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().hasKey).toBe(true)
    expect(useAuthStore.getState().needsPrivateKey).toBe(false)

    // Re-locking suspends key again and prevents restorePrivateKey while locked
    lock.syncFromBridge(true)
    await useAuthStore.getState().suspendKeyForLock()
    expect(zeroizeMock).toHaveBeenCalledTimes(2)
    expect(useAuthStore.getState().hasKey).toBe(false)

    storeKeyBytesMock.mockClear()
    await useAuthStore.getState().restorePrivateKey('b'.repeat(64))
    expect(storeKeyBytesMock).not.toHaveBeenCalled()
    expect(useAuthStore.getState().hasKey).toBe(false)
  })
})
