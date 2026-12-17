import { describe, it, expect } from 'vitest'
import { classifySharedMedia } from '../ChatMediaGalleryModal'
import type { DecryptedMessage } from '../../../types/nostr'

function makeMsg(id: string, createdAt: number, mediaType?: DecryptedMessage['mediaType'], mediaUrl?: string): DecryptedMessage {
  return {
    id,
    conversationId: 'peer1',
    senderPubkey: 'peer1',
    content: '',
    createdAt,
    isOwn: false,
    mediaType,
    mediaUrl,
  }
}

describe('classifySharedMedia', () => {
  it('groups media messages newest-first, deduplicates by id, and skips text-only messages', () => {
    const msgs = [
      makeMsg('text1', 100),
      makeMsg('img1', 110, 'image', 'https://b/1'),
      makeMsg('aud1', 120, 'audio', 'https://b/2'),
      makeMsg('img2', 150, 'image', 'https://b/3'),
      makeMsg('img1', 110, 'image', 'https://b/1'),
      makeMsg('vid1', 140, 'video', 'https://b/4'),
      makeMsg('doc1', 130, 'file', 'https://b/5'),
    ]
    const res = classifySharedMedia(msgs)
    expect(res.photos.map((m) => m.id)).toEqual(['img2', 'img1'])
    expect(res.audioVideo.map((m) => m.id)).toEqual(['vid1', 'aud1'])
    expect(res.files.map((m) => m.id)).toEqual(['doc1'])
  })
})
