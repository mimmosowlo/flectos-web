import { finalizeEvent } from 'nostr-tools'
import { hexToBytes, bytesToHex } from '@noble/hashes/utils'
import { sha256 } from '@noble/hashes/sha256'

// NIP-98 richiede base64 STANDARD (non base64url).
// L'evento ha solo campi hex/numeri/ASCII — btoa() non ha problemi di charset.
function toBase64(obj: object): string {
  return btoa(JSON.stringify(obj))
}

// Fix SEC-5: calcola SHA-256 del contenuto file per il tag "payload" NIP-98.
// Lega crittograficamente l'auth token al file specifico — previene sostituzione MITM.
async function filePayloadHash(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  return bytesToHex(sha256(new Uint8Array(buf)))
}

export async function createNip98AuthEvent(
  url: string,
  method: string,
  privkeyHex: string,
  payloadHash?: string
): Promise<object> {
  const tags: string[][] = [['u', url], ['method', method]]
  if (payloadHash) tags.push(['payload', payloadHash])
  return finalizeEvent(
    { kind: 27235, content: '', created_at: Math.floor(Date.now() / 1000), tags },
    hexToBytes(privkeyHex)
  )
}

export async function createNip98AuthEventNip07(
  url: string,
  method: string,
  payloadHash?: string
): Promise<object> {
  if (!window.nostr?.signEvent) throw new Error('Estensione NIP-07 non disponibile o non supporta signEvent')
  const tags: string[][] = [['u', url], ['method', method]]
  if (payloadHash) tags.push(['payload', payloadHash])
  return await window.nostr.signEvent({
    kind: 27235,
    content: '',
    created_at: Math.floor(Date.now() / 1000),
    tags
  })
}

export async function uploadFile(
  file: File,
  serverUrl: string,
  privkeyHex: string
): Promise<string> {
  const payloadHash = await filePayloadHash(file)
  const authEvent = await createNip98AuthEvent(serverUrl, 'POST', privkeyHex, payloadHash)
  return _doUpload(file, serverUrl, authEvent)
}

export async function uploadFileNip07(
  file: File,
  serverUrl: string
): Promise<string> {
  const payloadHash = await filePayloadHash(file)
  const authEvent = await createNip98AuthEventNip07(serverUrl, 'POST', payloadHash)
  return _doUpload(file, serverUrl, authEvent)
}

export async function uploadFileAny(
  file: File,
  serverUrl: string,
  privateKey: string | null,
  loginMethod: 'generated' | 'nsec' | 'nip07'
): Promise<string> {
  if (loginMethod === 'nip07') {
    return uploadFileNip07(file, serverUrl)
  }
  if (!privateKey) throw new Error('privateKey null con loginMethod non-nip07')
  return uploadFile(file, serverUrl, privateKey)
}

// Verifica che l'URL restituito dal server NIP-96 sia HTTPS/HTTP — blocca
// javascript:, data: e altri schemi arbitrari che potrebbero causare XSS.
function isValidFileUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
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
    throw new Error(`Upload fallito: ${res.status} — ${body.slice(0, 200)}`)
  }

  const data = await res.json()

  // nostr.build v2: { status: 'success', data: [{ url: '...' }] }
  if (data?.data?.[0]?.url) {
    const url = data.data[0].url
    if (!isValidFileUrl(url)) throw new Error(`URL file non valido restituito dal server: ${String(url).slice(0, 100)}`)
    return url
  }

  // fallback altri server NIP-96: { tags: [['url','...']] } o { nip94_event: { tags: [...] } }
  const tags: string[][] = data.tags ?? data.nip94_event?.tags ?? []
  const urlTag = tags.find((t: string[]) => t[0] === 'url')
  if (!urlTag || !isValidFileUrl(urlTag[1])) {
    throw new Error(`Risposta server non contiene URL valido. Body: ${JSON.stringify(data).slice(0, 200)}`)
  }
  return urlTag[1]
}
