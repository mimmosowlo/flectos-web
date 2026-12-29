import { describe, it, expect } from 'vitest'
import { classifyUploadError } from '../MessageInput'
import { BlossomUploadError } from '../../../lib/nostr/blossom'
import { AttachmentTooLargeError } from '../../../lib/media/mediaCrypto'
import { t } from '../../../i18n'
import { risolviMessaggio } from '../../../i18n/messaggio'

describe('classifyUploadError', () => {
  const kind = t('chat.mediaKind.attachment')

  it('402 propone upgrade con chat.input.outOfSpace', () => {
    const res = classifyUploadError(new BlossomUploadError('quota', 402), kind, true)
    expect(res.showUpgrade).toBe(true)
    expect(res.error).toEqual({ chiave: 'chat.input.outOfSpace', vars: { kind } })
  })

  it('507 BLOSSOM_FREE_TIER_FULL mostra errore tradotto e propone upgrade', () => {
    const msg = t('api.BLOSSOM_FREE_TIER_FULL')
    const err = new BlossomUploadError(msg, 507)
    const res = classifyUploadError(err, kind, true)
    expect(res.showUpgrade).toBe(true)
    expect(risolviMessaggio(res.error, t)).toBe(msg)
  })

  it('429 mostra errore senza proporre upgrade', () => {
    const msg = t('api.BLOSSOM_UPLOAD_RATE_LIMITED')
    const res = classifyUploadError(new BlossomUploadError(msg, 429, 30), kind, true)
    expect(res.showUpgrade).toBe(false)
    expect(risolviMessaggio(res.error, t)).toBe(msg)
  })

  it('413 e AttachmentTooLargeError mappano su chat.input.tooLarge', () => {
    expect(classifyUploadError(new BlossomUploadError('big', 413), kind, true)).toEqual({
      error: { chiave: 'chat.input.tooLarge' },
      showUpgrade: false,
    })
    expect(classifyUploadError(new AttachmentTooLargeError('too large'), kind, true)).toEqual({
      error: { chiave: 'chat.input.tooLarge' },
      showUpgrade: false,
    })
  })

  it('offline mappa su chat.input.offline senza upgrade', () => {
    expect(classifyUploadError(new Error('network'), kind, false)).toEqual({
      error: { chiave: 'chat.input.offline', vars: { kind } },
      showUpgrade: false,
    })
  })

  it('uploadUnavailable è valorizzata e distinta da uploadFailed', () => {
    const unavailable = t('chat.input.uploadUnavailable')
    expect(unavailable.length).toBeGreaterThan(0)
    expect(unavailable).not.toBe(t('chat.input.uploadFailed', { kind }))
  })
})
