import { describe, it, expect, vi, afterEach } from 'vitest'
import { classifySharedMedia, findMissingMediaIds, selectAutoProbeCandidates } from '../ChatMediaGalleryModal'
import { probeMediaExists, MediaDownloadError, isMediaDefinitelyGoneError } from '../../../lib/media/mediaCrypto'
import type { DecryptedMessage } from '../../../types/nostr'

function makeMsg(
  id: string,
  createdAt: number,
  mediaType?: DecryptedMessage['mediaType'],
  mediaUrl?: string,
  extra: Partial<DecryptedMessage> = {},
): DecryptedMessage {
  return {
    id,
    conversationId: 'peer1',
    senderPubkey: 'peer1',
    content: '',
    createdAt,
    isOwn: false,
    mediaType,
    mediaUrl,
    ...extra,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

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

  it('excludes expired, failed, invalid-url, deleted/hidden, and missing-on-server media', () => {
    const nowSec = 1_700_000_000
    const msgs = [
      makeMsg('ok', 100, 'image', 'https://flectos.com/blossom/ok', { expiresAt: nowSec + 60 }),
      makeMsg('expired', 110, 'image', 'https://flectos.com/blossom/exp', { expiresAt: nowSec - 1 }),
      makeMsg('failed', 120, 'image', 'https://flectos.com/blossom/fail', { sendState: 'failed' }),
      makeMsg('insecure', 130, 'image', 'http://example.com/a.jpg'),
      makeMsg('deleted', 140, 'audio', 'https://flectos.com/blossom/del'),
      makeMsg('gone404', 150, 'file', 'https://flectos.com/blossom/gone'),
    ]
    const res = classifySharedMedia(msgs, {
      nowSec,
      missingIds: new Set(['gone404']),
      isExcluded: (m) => m.id === 'deleted',
    })
    expect(res.photos.map((m) => m.id)).toEqual(['ok'])
    expect(res.audioVideo).toEqual([])
    expect(res.files).toEqual([])
  })
})

describe('findMissingMediaIds & probeMediaExists', () => {
  it('flags only definitely missing blobs (404/410) and keeps exists/unknown while deduplicating URLs', async () => {
    const probe = vi.fn(async (url: string) => {
      if (url.endsWith('/gone')) return 'missing' as const
      if (url.endsWith('/offline')) return 'unknown' as const
      return 'exists' as const
    })
    const msgs = [
      makeMsg('m1', 10, 'image', 'https://flectos.com/blossom/ok'),
      makeMsg('m2', 20, 'image', 'https://flectos.com/blossom/gone'),
      makeMsg('m3', 30, 'file', 'https://flectos.com/blossom/gone'),
      makeMsg('m4', 40, 'audio', 'https://flectos.com/blossom/offline'),
    ]
    const missing = await findMissingMediaIds(msgs, probe)
    expect(Array.from(missing).sort()).toEqual(['m2', 'm3'])
    expect(probe).toHaveBeenCalledTimes(3)
  })

  it('probeMediaExists distinguishes 200, 404/410, 405/500, network errors, and invalid URLs', async () => {
    expect(await probeMediaExists('not-a-url')).toBe('missing')
    expect(await probeMediaExists('http://flectos.com/blossom/abc')).toBe('missing')

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200 } as Response)))
    expect(await probeMediaExists('https://flectos.com/blossom/abc')).toBe('exists')

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 } as Response)))
    expect(await probeMediaExists('https://flectos.com/blossom/abc')).toBe('missing')

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 410 } as Response)))
    expect(await probeMediaExists('https://flectos.com/blossom/abc')).toBe('missing')

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 405 } as Response)))
    expect(await probeMediaExists('https://flectos.com/blossom/abc')).toBe('unknown')

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    expect(await probeMediaExists('https://flectos.com/blossom/abc')).toBe('unknown')

    expect(isMediaDefinitelyGoneError(new MediaDownloadError(404, '404'))).toBe(true)
    expect(isMediaDefinitelyGoneError(new MediaDownloadError(410, '410'))).toBe(true)
    expect(isMediaDefinitelyGoneError(new MediaDownloadError(500, '500'))).toBe(false)
    expect(isMediaDefinitelyGoneError(new Error('network'))).toBe(false)
  })

  it('excludes peer media from automatic HEAD probing [PRIV-01]', () => {
    const msgs = [
      makeMsg('own', 10, 'image', 'https://flectos.com/blossom/own', { isOwn: true }),
      makeMsg('peer', 20, 'image', 'https://tracker.example/pixel', { isOwn: false }),
    ]
    expect(selectAutoProbeCandidates(msgs).map((m) => m.id)).toEqual(['own'])
  })
})
