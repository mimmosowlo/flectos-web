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

// F-60, l'endpoint push e' un URL scelto da chi chiama, e il gateway ci fara'
// POST sopra a ogni notifica. Lo schema https da solo non basta: `https://127.0.0.1`
// lo soddisfa. La guardia SSRF esisteva gia' (scritta per /blossom/mirror) e
// semplicemente non era cablata qui.
describe('endpoint che puntano all\'interno (F-60)', () => {
  it.each([
    ['loopback', 'https://127.0.0.1/push/abc'],
    ['localhost', 'https://localhost/push/abc'],
    ['rete privata', 'https://192.168.1.10/push/abc'],
    ['10/8', 'https://10.0.0.5/push/abc'],
    ['link-local / metadata', 'https://169.254.169.254/latest/meta-data'],
    ['loopback IPv6', 'https://[::1]/push/abc'],
    ['TLD interno', 'https://gateway.internal/push/abc'],
  ])('rifiuta %s', (_caso, endpoint) => {
    expect(parsePushSubscription({ subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' } } })).toBeNull()
  })

  it.each([
    ['FCM', 'https://fcm.googleapis.com/fcm/send/abc123'],
    ['Mozilla', 'https://updates.push.services.mozilla.com/wpush/v2/abc'],
    ['Apple', 'https://web.push.apple.com/abc123'],
    ['Windows', 'https://wns2-par02p.notify.windows.com/w/?token=abc'],
  ])('accetta un endpoint vero di %s', (_caso, endpoint) => {
    // L'allowlist per vendor sarebbe piu' stretta, ma murerebbe fuori un browser
    // nuovo senza preavviso: qui basta che il bersaglio non sia interno.
    expect(parsePushSubscription({ subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' } } }))
      .toMatchObject({ endpoint })
  })

  it('http in chiaro resta rifiutato', () => {
    const endpoint = 'http://fcm.googleapis.com/fcm/send/abc'
    expect(parsePushSubscription({ subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' } } })).toBeNull()
  })

  it('rifiuta campi oversize o con whitespace/control chars [SEC-07]', () => {
    const longEndpoint = `https://fcm.googleapis.com/fcm/send/${'a'.repeat(2050)}`
    expect(parsePushSubscription({ subscription: { endpoint: longEndpoint, keys: { p256dh: 'p', auth: 'a' } } })).toBeNull()
    expect(parsePushSubscription({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p'.repeat(257), auth: 'a' } } })).toBeNull()
    expect(parsePushSubscription({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a'.repeat(129) } } })).toBeNull()
    expect(parsePushSubscription({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'bad key', auth: 'a' } } })).toBeNull()
  })
})
