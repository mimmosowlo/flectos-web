// Validazione della PushSubscription: una forma sbagliata salvata = push che non
// partono mai o crash del send. Copre forma valida e i campi mancanti/errati.
import { describe, it, expect } from 'vitest'
import { parsePushSubscription } from '../subscription'

const valid = {
  subscription: {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    keys: { p256dh: 'BPk...key', auth: 'authsecret' },
  },
}

describe('parsePushSubscription', () => {
  it('subscription valida', () => {
    expect(parsePushSubscription(valid)).toEqual({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      p256dh: 'BPk...key',
      auth: 'authsecret',
    })
  })
  it('endpoint non https -> null', () => {
    expect(parsePushSubscription({ subscription: { ...valid.subscription, endpoint: 'http://x/y' } })).toBeNull()
  })
  it('endpoint mancante -> null', () => {
    expect(parsePushSubscription({ subscription: { keys: valid.subscription.keys } })).toBeNull()
  })
  it('keys mancanti -> null', () => {
    expect(parsePushSubscription({ subscription: { endpoint: valid.subscription.endpoint } })).toBeNull()
  })
  it('p256dh o auth vuoti -> null', () => {
    expect(parsePushSubscription({ subscription: { endpoint: valid.subscription.endpoint, keys: { p256dh: '', auth: 'a' } } })).toBeNull()
    expect(parsePushSubscription({ subscription: { endpoint: valid.subscription.endpoint, keys: { p256dh: 'p', auth: '' } } })).toBeNull()
  })
  it('body vuoto/non-oggetto -> null', () => {
    expect(parsePushSubscription(null)).toBeNull()
    expect(parsePushSubscription({})).toBeNull()
    expect(parsePushSubscription('x')).toBeNull()
  })
})
