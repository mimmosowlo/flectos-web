import { describe, it, expect, vi, beforeEach } from 'vitest'

const { revokeMock } = vi.hoisted(() => ({ revokeMock: vi.fn() }))
vi.mock('../mediaCrypto', () => ({
  revokeDecryptedMediaUrl: revokeMock,
}))

import { useChatStore } from '../../../store/chatStore'
import { useGroupStore } from '../../../store/groupStore'
import { revokeDecryptedMediaUrlIfUnused } from '../revokeIfUnused'

describe('revokeDecryptedMediaUrlIfUnused [SEC-12]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useChatStore.setState({ messages: {} })
    useGroupStore.setState({ groupMessages: {} })
  })

  it('keeps blob URL alive when another DM or group message shares the same mediaUrl', () => {
    const shared = 'https://media.example/blob1'
    useChatStore.setState({
      messages: {
        c1: [
          { id: 'm1', mediaUrl: shared } as never,
          { id: 'm2', mediaUrl: shared } as never,
        ],
      },
    })
    expect(revokeDecryptedMediaUrlIfUnused(shared, new Set(['m1']))).toBe(false)
    expect(revokeMock).not.toHaveBeenCalled()

    // Deleting the last DM copy when a group copy still exists keeps it alive
    useGroupStore.setState({
      groupMessages: {
        g1: [{ id: 'gm1', mediaUrl: shared } as never],
      },
    })
    expect(revokeDecryptedMediaUrlIfUnused(shared, new Set(['m1', 'm2']))).toBe(false)
    expect(revokeMock).not.toHaveBeenCalled()

    // Once no remaining message references it, revoke runs
    expect(revokeDecryptedMediaUrlIfUnused(shared, new Set(['m1', 'm2', 'gm1']))).toBe(true)
    expect(revokeMock).toHaveBeenCalledWith(shared)
  })
})
