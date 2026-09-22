import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, isRemoteLogin, type NostrSigner } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'
import { t } from '../../i18n'

// NIP-98 richiede base64 STANDARD (non base64url).
// L'evento ha solo campi hex/numeri/ASCII, btoa() non ha problemi di charset.
function toBase64(obj: object): string {
  return btoa(JSON.stringify(obj))
}

// Fix SEC-5: calcola SHA-256 del contenuto file per il tag "payload" NIP-98.
// Lega crittograficamente l'auth token al file specifico, previene sostituzione MITM.
async function filePayloadHash(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  return bytesToHex(sha256(new Uint8Array(buf)))
}

/**
 * Nonce dell'evento NIP-98: 16 byte casuali in esadecimale (FL-24).
 *
 * L'evento di auth ha `created_at` in SECONDI e i tag sono solo `u`/`method`/
 * `payload`: due richieste identiche partite nello stesso secondo producevano un
 * evento byte per byte identico, quindi con lo STESSO id. Finché il server non
 * consumava gli eventi la cosa non si notava; da FL-24 gli endpoint firmati sono
 * monouso (`used_auth_events`, 401 AUTH_REPLAY al riuso), quindi la seconda delle
 * due veniva rifiutata — un doppio clic su "Revoca", o due componenti che chiedono
 * lo stesso servizio nello stesso istante, mostravano un errore su
 * un'operazione riuscita.
 *
 * Il tag non è nella spec NIP-98 (che elenca `u` e `method` come obbligatori e non
 * vieta tag aggiuntivi) e il server non lo legge: serve solo a rendere diverso
 * l'id, che copre tutti i tag. Vale per QUALSIASI server NIP-98, non solo il
 * nostro: un evento riusabile è riusabile ovunque venga accettato.
 */
function nonceNip98(): string {
  const b = crypto.getRandomValues(new Uint8Array(16))
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

export async function createNip98AuthEvent(
  url: string,
  method: string,
  payloadHash?: string
): Promise<object> {
  const tags: string[][] = [['u', url], ['method', method]]
  if (payloadHash) tags.push(['payload', payloadHash])
  tags.push(['nonce', nonceNip98()])
  return getCryptoWorker().signEvent(
    { kind: 27235, content: '', created_at: Math.floor(Date.now() / 1000), tags }
  )
}

export async function createNip98AuthEventNip07(
  url: string,
  method: string,
  signer: NostrSigner,
  payloadHash?: string
): Promise<object> {
  const tags: string[][] = [['u', url], ['method', method]]
  if (payloadHash) tags.push(['payload', payloadHash])
  tags.push(['nonce', nonceNip98()])
  return await signer.signEvent({
    kind: 27235,
    content: '',
    created_at: Math.floor(Date.now() / 1000),
    tags
  })
}

export async function uploadFile(
  file: File,
  serverUrl: string
): Promise<string> {
  const payloadHash = await filePayloadHash(file)
  const authEvent = await createNip98AuthEvent(serverUrl, 'POST', payloadHash)
  return _doUpload(file, serverUrl, authEvent)
}

export async function uploadFileNip07(
  file: File,
  serverUrl: string,
  signer: NostrSigner
): Promise<string> {
  const payloadHash = await filePayloadHash(file)
  const authEvent = await createNip98AuthEventNip07(serverUrl, 'POST', signer, payloadHash)
  return _doUpload(file, serverUrl, authEvent)
}

export async function uploadFileAny(
  file: File,
  serverUrl: string,
  loginMethod: LoginMethod
): Promise<string> {
  if (isRemoteLogin(loginMethod)) {
    return uploadFileNip07(file, serverUrl, getSigner(loginMethod))
  }
  return uploadFile(file, serverUrl)
}

// Verifica che l'URL restituito dal server NIP-96 sia HTTPS/HTTP, blocca
// javascript:, data: e altri schemi arbitrari che potrebbero causare XSS.
function isValidFileUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

async function _doUpload(file: File, serverUrl: string, authEvent: object): Promise<string> {
  const authHeader = toBase64(authEvent)
  const formData = new FormData()
  formData.append('file', file)

  const res = await fetch(serverUrl, {
    method: 'POST',
    headers: { 'Authorization': `Nostr ${authHeader}` },
    body: formData
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(t('nip96.error.uploadFailed', { status: res.status, body: body.slice(0, 200) }))
  }

  const data = await res.json()

  // nostr.build v2: { status: 'success', data: [{ url: '...' }] }
  if (data?.data?.[0]?.url) {
    const url = data.data[0].url
    if (!isValidFileUrl(url)) throw new Error(t('nip96.error.invalidFileUrl', { url: String(url).slice(0, 100) }))
    return url
  }

  // fallback altri server NIP-96: { tags: [['url','...']] } o { nip94_event: { tags: [...] } }
  const tags: string[][] = data.tags ?? data.nip94_event?.tags ?? []
  const urlTag = tags.find((t: string[]) => t[0] === 'url')
  if (!urlTag || !isValidFileUrl(urlTag[1])) {
    throw new Error(t('nip96.error.noUrlInResponse', { body: JSON.stringify(data).slice(0, 200) }))
  }
  return urlTag[1]
}
