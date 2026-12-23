// Genera una coppia di chiavi VAPID per il Web Push gateway (Fase 3), nel formato
// atteso da functions/lib/push/webpush.ts:
//   VAPID_PUBLIC  = base64url del punto EC non compresso (0x04||X||Y), 65 byte
//   VAPID_PRIVATE = base64url dello scalare privato d (dalla JWK)
// Uso: node scripts/gen-vapid.mjs
// La PRIVATE è un SEGRETO: impostala come secret Cloudflare, mai nel repo.

const b64url = (u8) =>
  Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))
const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey)

console.log('VAPID_PUBLIC  =', b64url(rawPub))
console.log('VAPID_PRIVATE =', jwk.d)
console.log('VAPID_SUBJECT =', 'mailto:admin@flectos.com')
