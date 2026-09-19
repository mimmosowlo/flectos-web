import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, isRemoteLogin } from './remoteSigner'
import type { LoginMethod } from '../../store/authStore'
import { t, type TranslationKey } from '../../i18n'
import { codiceNotoDaCorpo, traduciCodice } from '../api/errori'

// Blossom (BUD-01/02): upload di blob OPACHI indirizzati per SHA-256. A differenza
// dei server NIP-96, che processano/validano i media e rifiutano l'octet-stream
// (nostr.build 500, nostrcheck.me 400 "mime not allowed"), Blossom memorizza
// qualunque byte. È quindi la destinazione corretta per i media E2EE, che sono
// ciphertext application/octet-stream. Autenticazione: evento kind:24242.

async function sha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  return bytesToHex(sha256(new Uint8Array(buf)))
}

// btoa su JSON ASCII (l'evento ha solo hex/numeri/ASCII): nessun problema di charset.
function toBase64(obj: object): string {
  return btoa(JSON.stringify(obj))
}

// Evento di autorizzazione Blossom (BUD-01/02): kind:24242 con verb (tag "t"), il
// tag "x" = SHA-256 del blob (lega il token al file) e una scadenza breve.
async function buildAuthHeader(verb: 'upload' | 'delete' | 'list', xHash: string | null, loginMethod: LoginMethod): Promise<string> {
  const content = verb === 'delete' ? t('blossom.auth.delete') : verb === 'list' ? t('blossom.auth.list') : t('blossom.auth.upload')
  const tags: string[][] = [['t', verb]]
  if (xHash) tags.push(['x', xHash]) // `list` non è legato a un blob specifico
  tags.push(['expiration', String(Math.floor(Date.now() / 1000) + 3600)])
  const template = { kind: 24242, content, created_at: Math.floor(Date.now() / 1000), tags }
  const event = isRemoteLogin(loginMethod)
    ? await getSigner(loginMethod).signEvent(template)
    : await getCryptoWorker().signEvent(template)
  return `Nostr ${toBase64(event)}`
}

// Blocca schemi non-https nell'URL restituito (anti-XSS, come per NIP-96).
function isHttpsUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Il messaggio per una risposta Blossom non-ok.
 *
 * Sotto lo stesso percorso convivono due server diversi, e questo è il punto:
 *
 *  - il NOSTRO (`/blossom`, quello di default) risponde `{error: <CODICE>}` con
 *    i codici di `codici.ts`, e la frase esiste in due lingue;
 *  - un server Blossom di TERZI risponde con i codici di protocollo
 *    (`quota_exceeded`, `too_large`, …) che il dizionario non copre — e non deve
 *    coprire, perché rinominarli romperebbe il contratto verso i client di terzi.
 *
 * Quindi: se il corpo porta un codice NOSTRO si mostra la frase tradotta, che è
 * ciò che l'utente deve leggere per capire («Free space exhausted: move to the
 * trial» invece di `{"error":"BLOSSOM_FREE_TIER_FULL"}`); altrimenti resta il
 * messaggio generico con stato e corpo, che per un server che non conosciamo è
 * l'unica traccia utile per capire cosa ha risposto.
 */
function messaggioBlossom(
  corpo: string,
  stato: number,
  chiave: TranslationKey,
): string {
  const noto = codiceNotoDaCorpo(corpo)
  if (noto) return traduciCodice(noto.error as string, noto.dettaglio)
  return t(chiave, { status: stato, body: corpo.slice(0, 200) })
}

/**
 * Carica un blob su un server Blossom (PUT <server>/upload) e restituisce l'URL
 * https del blob (content-addressed per SHA-256). Usato per i media E2EE: il file
 * passato è già ciphertext.
 */
export async function uploadBlobBlossom(
  file: File,
  server: string,
  loginMethod: LoginMethod
): Promise<string> {
  const xHash = await sha256Hex(file)
  const authHeader = await buildAuthHeader('upload', xHash, loginMethod)
  const endpoint = server.replace(/\/+$/, '') + '/upload'

  const res = await fetch(endpoint, {
    method: 'PUT',
    headers: {
      'Authorization': authHeader,
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(messaggioBlossom(body, res.status, 'blossom.error.uploadFailed'))
  }

  // BUD-02: la risposta è un "blob descriptor" { url, sha256, size, type, ... }.
  const data = await res.json().catch(() => null)
  if (!isHttpsUrl(data?.url)) {
    throw new Error(t('blossom.error.noValidUrl', { body: JSON.stringify(data).slice(0, 200) }))
  }
  return data.url
}

/**
 * Elimina un blob dal server Blossom (BUD-02, DELETE /<sha256>) con auth firmata
 * (verb "delete", tag x = hash). Usato dal backup per rimuovere lo snapshot
 * precedente e non accumulare quota. 404 è tollerato (già assente = ok).
 */
export async function deleteBlobBlossom(
  sha256: string,
  server: string,
  loginMethod: LoginMethod
): Promise<void> {
  const authHeader = await buildAuthHeader('delete', sha256, loginMethod)
  const endpoint = server.replace(/\/+$/, '') + '/' + sha256
  const res = await fetch(endpoint, { method: 'DELETE', headers: { Authorization: authHeader } })
  if (!res.ok && res.status !== 404) {
    const body = await res.text().catch(() => '')
    throw new Error(messaggioBlossom(body, res.status, 'blossom.error.deleteFailed'))
  }
}

export interface BlossomBlob {
  sha256: string
  size: number
  type: string
  uploaded: number // epoch secondi
}

/** Elenca i blob posseduti dalla pubkey (owner-only, verb "list"). Per "Libera spazio". */
export async function listBlobsBlossom(server: string, pubkey: string, loginMethod: LoginMethod): Promise<BlossomBlob[]> {
  const authHeader = await buildAuthHeader('list', null, loginMethod)
  const endpoint = server.replace(/\/+$/, '') + '/list/' + pubkey
  const res = await fetch(endpoint, { headers: { Authorization: authHeader } })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(messaggioBlossom(body, res.status, 'blossom.error.listFailed'))
  }
  const data = await res.json().catch(() => null)
  if (!Array.isArray(data)) return []
  return data.map((b) => ({
    sha256: String(b.sha256 ?? ''),
    size: Number(b.size) || 0,
    type: String(b.type ?? 'application/octet-stream'),
    uploaded: Number(b.uploaded) || 0,
  }))
}
