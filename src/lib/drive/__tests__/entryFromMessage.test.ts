// entryFromMessage: dal messaggio (DM o gruppo) all'entry /allegati. Copre il caso
// E2EE (chiave+nonce+hash → blob Blossom) e il caso in chiaro (gruppi legacy →
// solo url, nessuna chiave). Puro.
import { describe, it, expect } from 'vitest'
import { entryFromMessage } from '../attachments'
import { ATTACHMENTS_FOLDER } from '../manifest'
import type { DecryptedMessage } from '../../../types/nostr'

function msg(over: Partial<DecryptedMessage>): DecryptedMessage {
  return {
    id: 'm1', conversationId: 'c1', senderPubkey: 'p1', content: '',
    createdAt: 1000, isOwn: false, ...over,
  }
}

describe('entryFromMessage', () => {
  it('null se manca l\'URL', () => {
    expect(entryFromMessage(msg({ mediaType: 'image' }))).toBeNull()
  })

  it('E2EE: chiave/nonce/hash → chat ref con chiave e url', () => {
    const e = entryFromMessage(msg({
      mediaType: 'image', mediaUrl: 'https://blossom.example/abc', mediaMime: 'image/png',
      mediaHash: 'a'.repeat(64), mediaKey: 'k'.repeat(64), mediaNonce: 'n'.repeat(24),
    }))!
    expect(e.origin).toBe('chat')
    expect(e.folder).toBe(ATTACHMENTS_FOLDER)
    expect(e.chat?.key).toBe('k'.repeat(64))
    expect(e.chat?.sha256).toBe('a'.repeat(64))
    expect(e.chat?.server).toBe('https://blossom.example')
    expect(e.chat?.url).toBe('https://blossom.example/abc')
    expect(e.name).toBe('Immagine 1970-01-01.png')
  })

  it('in chiaro: solo url → nessuna chiave, sha vuoto', () => {
    const e = entryFromMessage(msg({
      mediaType: 'image', mediaUrl: 'https://nostr.build/i/foto.jpg',
    }))!
    expect(e.chat?.key).toBeUndefined()
    expect(e.chat?.sha256).toBe('')
    expect(e.chat?.url).toBe('https://nostr.build/i/foto.jpg')
    expect(e.mime).toBe('image/jpeg') // ripiego dal tipo
  })
})
