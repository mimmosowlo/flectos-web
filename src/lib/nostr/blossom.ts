import { bytesToHex } from '@noble/hashes/utils.js'
import { getCryptoWorker } from '../crypto/workerClient'
import { getSigner, isRemoteLogin } from './remoteSigner'
import { normalizeBlossomServerUrl } from './blossomList'
import type { LoginMethod } from '../../store/authStore'
import { t, type TranslationKey } from '../../i18n'
import { codiceNotoDaCorpo, traduciCodice } from '../api/errori'

// Blossom (BUD-01/02): upload di blob OPACHI indirizzati per SHA-256. A differenza
// dei server NIP-96, che processano/validano i media e rifiutano l'octet-stream
// (nostr.build 500, nostrcheck.me 400 "mime not allowed"), Blossom memorizza
// qualunque byte. È quindi la destinazione corretta per i media E2EE, che sono
// ciphertext application/octet-stream. Autenticazione: evento kind:24242.

const HEX64_RE = /^[0-9a-f]{64}$/i

async function sha256Hex(file: File): Promise<string> {
  let buf: ArrayBuffer | null = await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buf)
  buf = null
  return bytesToHex(new Uint8Array(digest))
}

// btoa su JSON ASCII (l'evento ha solo hex/numeri/ASCII): nessun problema di charset.
function toBase64(obj: object): string {
  return btoa(JSON.stringify(obj))
}

/**
 * Il dominio nudo del server Blossom, per il tag `server` di BUD-11.
 *
 * BUD-11 vuole un "lowercase domain name only (e.g. `cdn.example.com`), not a
 * full URL": `URL.host` è esattamente questo (porta inclusa quando c'è, così in
 * sviluppo `localhost:8788` combacia con quello che vede il server).
 *
 * `null` quando l'URL non è interpretabile. Non è un caso che capita — il valore
 * arriva dalle impostazioni, che accettano solo `https://`, e il default è
 * `location.origin` — ma se succede il `fetch` verso quell'URL fallisce comunque
 * e il token non parte: meglio nessun token che un token senza binding.
 */
function hostDelServer(server: string): string | null {
  try {
    return new URL(server).host.toLowerCase()
  } catch {
    return null
  }
}

// Evento di autorizzazione Blossom (BUD-01/11): kind:24242 con verb (tag "t"), il
// tag "x" = SHA-256 del blob (lega il token al file) e una scadenza breve.
//
// Il tag `server` (BUD-11) lega il token al dominio che lo riceve. Senza, BUD-11
// è esplicito: "a token that does not include a `server` tag is valid on any
// Blossom server that accepts it… an unscoped `delete` token intercepted from
// one server can be reused to delete the same blob from any other server". Il
// binding non difende dall'uso del token contro il server per cui è stato
// emesso — quello lo fanno il verbo, il tag `x` e la scadenza breve — toglie di
// valore al token OVUNQUE ALTRO.
async function buildAuthHeader(verb: 'upload' | 'delete' | 'list', xHash: string | null, loginMethod: LoginMethod, server: string): Promise<string> {
  const content = verb === 'delete' ? t('blossom.auth.delete') : verb === 'list' ? t('blossom.auth.list') : t('blossom.auth.upload')
  const tags: string[][] = [['t', verb]]
  if (xHash) tags.push(['x', xHash]) // `list` non è legato a un blob specifico
  const host = hostDelServer(server)
  if (host) tags.push(['server', host])
  const now = Math.floor(Date.now() / 1000)
  const ttlSec = verb === 'delete' ? 300 : 900
  tags.push(['expiration', String(now + ttlSec)])
  const template = { kind: 24242, content, created_at: now, tags }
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
 * Un upload Blossom non riuscito, con la CAUSA separata dal messaggio.
 *
 * Il messaggio è per l'utente e cambia con la lingua; `status` è per il codice
 * che deve DECIDERE. La differenza conta: il Drive carica un file da GB in
 * decine di chunk, e un guasto transitorio (rete che cade, 5xx, 429) va
 * ritentato, mentre un 402 o un 413 no — ritentare non cambierebbe l'esito e
 * brucerebbe solo traffico. Prima quell'informazione viveva dentro la frase
 * (`includes('402')`), cioè nel posto sbagliato.
 *
 * `status === null` significa che la richiesta non è nemmeno partita: `fetch`
 * ha rifiutato (rete assente, DNS, CORS). È il caso più ritentabile di tutti.
 */
export class BlossomUploadError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** Solo sul 429: secondi da aspettare prima di riprovare. */
    readonly retryAfterSec?: number,
  ) {
    super(message)
    this.name = 'BlossomUploadError'
  }
}

/**
 * Secondi da aspettare secondo `Retry-After`.
 *
 * L'header ammette due forme, secondi (`Retry-After: 120`) o data HTTP: i server
 * di terzi usano l'una o l'altra, e leggerne solo una significherebbe
 * interpretare una data come `NaN` e rinunciare ad aspettare proprio quando il
 * server ha detto quanto. Senza header si ripiega su un valore breve: un 429
 * esiste, e interpretarlo come "riprova subito" sarebbe la cosa peggiore.
 */
export function retryAfterSecondi(res: Response, def = 60): number {
  const raw = res.headers.get('Retry-After')?.trim()
  if (!raw) return def
  if (/^\d+$/.test(raw)) return Math.max(1, Number(raw))
  const quando = Date.parse(raw)
  if (Number.isFinite(quando)) return Math.max(1, Math.ceil((quando - Date.now()) / 1000))
  return def
}

/**
 * Carica un blob su un server Blossom (PUT <server>/upload) e restituisce l'URL
 * https del blob (content-addressed per SHA-256). Usato per i media E2EE: il file
 * passato è già ciphertext.
 */
function parseRetryAfterHeader(raw: string | null, def = 60): number {
  const trimmed = raw?.trim()
  if (!trimmed) return def
  if (/^\d+$/.test(trimmed)) return Math.max(1, Number(trimmed))
  const quando = Date.parse(trimmed)
  if (Number.isFinite(quando)) return Math.max(1, Math.ceil((quando - Date.now()) / 1000))
  return def
}

function putBlobWithProgress(
  endpoint: string,
  authHeader: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<{ ok: boolean; status: number; text: string; retryAfter: string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', endpoint, true)
    xhr.setRequestHeader('Authorization', authHeader)
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    let lastPct = -1
    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable || ev.total <= 0) return
      const pct = Math.max(0, Math.min(100, Math.round((ev.loaded / ev.total) * 100)))
      if (pct !== lastPct) {
        lastPct = pct
        onProgress(pct)
      }
    }
    xhr.onload = () => {
      if (lastPct < 100) onProgress(100)
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        text: xhr.responseText ?? '',
        retryAfter: xhr.getResponseHeader('Retry-After'),
      })
    }
    xhr.onerror = () => reject(new BlossomUploadError('Network error', null))
    xhr.onabort = () => reject(new BlossomUploadError('Upload aborted', null))
    xhr.send(file)
  })
}

export interface BlossomUploadOptions {
  precomputedSha256?: string
}

export interface BlossomRetryOptions extends BlossomUploadOptions {
  onProgress?: (percent: number) => void
  maxAttempts?: number
  maxRetryAfterSec?: number
  sleep?: (ms: number) => Promise<void>
}

export async function uploadBlobBlossom(
  file: File,
  server: string,
  loginMethod: LoginMethod,
  onProgress?: (percent: number) => void,
  options?: BlossomUploadOptions,
): Promise<string> {
  const precomputed = options?.precomputedSha256?.trim().toLowerCase()
  const xHash = precomputed && HEX64_RE.test(precomputed) ? precomputed : await sha256Hex(file)
  const authHeader = await buildAuthHeader('upload', xHash, loginMethod, server)
  const endpoint = server.replace(/\/+$/, '') + '/upload'

  if (onProgress && typeof XMLHttpRequest !== 'undefined') {
    onProgress(0)
    const res = await putBlobWithProgress(endpoint, authHeader, file, onProgress)
    if (!res.ok) {
      const messaggio = messaggioBlossom(res.text, res.status, 'blossom.error.uploadFailed')
      throw new BlossomUploadError(
        messaggio,
        res.status,
        res.status === 429 ? parseRetryAfterHeader(res.retryAfter) : undefined,
      )
    }
    let data: { url?: unknown } | null = null
    try {
      data = JSON.parse(res.text) as { url?: unknown }
    } catch {
      data = null
    }
    if (!isHttpsUrl(data?.url)) {
      throw new BlossomUploadError(
        t('blossom.error.noValidUrl', { body: res.text.slice(0, 200) }),
        res.status,
      )
    }
    return data.url
  }

  let res: Response
  try {
    res = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        'Authorization': authHeader,
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    })
  } catch (e) {
    // Rete assente, DNS, richiesta interrotta: `fetch` rifiuta senza risposta.
    // È distinto da un rifiuto del server, e chi chiama deve poterlo sapere.
    throw new BlossomUploadError(e instanceof Error ? e.message : String(e), null)
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    const messaggio = messaggioBlossom(body, res.status, 'blossom.error.uploadFailed')
    throw new BlossomUploadError(
      messaggio,
      res.status,
      res.status === 429 ? retryAfterSecondi(res) : undefined,
    )
  }

  // BUD-02: la risposta è un "blob descriptor" { url, sha256, size, type, ... }.
  const data = await res.json().catch(() => null)
  if (!isHttpsUrl(data?.url)) {
    throw new Error(t('blossom.error.noValidUrl', { body: JSON.stringify(data).slice(0, 200) }))
  }
  return data.url
}

const DEFAULT_MAX_UPLOAD_ATTEMPTS = 3
const DEFAULT_MAX_RETRY_AFTER_SEC = 60
const RETRY_BACKOFF_BASE_MS = 1_500
const RETRY_BACKOFF_MAX_MS = 15_000

function retryDelayMs(err: unknown, attempt: number, maxAttempts: number, maxRetryAfterSec: number): number | null {
  if (!(err instanceof BlossomUploadError)) return null
  if (attempt >= maxAttempts) return null
  if (err.status === 429) {
    const sec = err.retryAfterSec ?? 60
    return sec <= maxRetryAfterSec ? Math.max(1, sec) * 1_000 : null
  }
  if (err.status === null || err.status >= 500) {
    return Math.min(RETRY_BACKOFF_BASE_MS * 2 ** (attempt - 1), RETRY_BACKOFF_MAX_MS)
  }
  return null
}

/**
 * Uploads a blob to Blossom with bounded retry on transient failures
 * (`status === null`, `5xx`, and `429` respecting `Retry-After` up to `maxRetryAfterSec`).
 * Permanent errors (`400/401/402/403/413`) fail immediately without retrying.
 */
export async function uploadBlobBlossomWithRetry(
  file: File,
  server: string,
  loginMethod: LoginMethod,
  options?: BlossomRetryOptions,
): Promise<string> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? DEFAULT_MAX_UPLOAD_ATTEMPTS)
  const maxRetryAfterSec = Math.max(1, options?.maxRetryAfterSec ?? DEFAULT_MAX_RETRY_AFTER_SEC)
  const sleep = options?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))

  for (let attempt = 1; ; attempt++) {
    try {
      return await uploadBlobBlossom(
        file,
        server,
        loginMethod,
        options?.onProgress,
        options?.precomputedSha256 ? { precomputedSha256: options.precomputedSha256 } : undefined,
      )
    } catch (e) {
      const delay = retryDelayMs(e, attempt, maxAttempts, maxRetryAfterSec)
      if (delay === null) throw e
      await sleep(delay)
    }
  }
}

/**
 * Best-effort BUD-04 mirror (`PUT <targetServer>/mirror`).
 * Rejects non-HTTPS or private target URLs and returns the mirrored blob URL or null.
 */
export async function mirrorBlobBlossom(
  sourceUrl: string,
  sha256HexStr: string,
  targetServer: string,
  loginMethod: LoginMethod,
): Promise<string | null> {
  const cleanHash = sha256HexStr.trim().toLowerCase()
  if (!HEX64_RE.test(cleanHash)) return null
  if (!isHttpsUrl(sourceUrl)) return null
  const normalizedTarget = normalizeBlossomServerUrl(targetServer, { allowPrivate: false })
  if (!normalizedTarget) return null
  try {
    const authHeader = await buildAuthHeader('upload', cleanHash, loginMethod, normalizedTarget)
    const res = await fetch(`${normalizedTarget}/mirror`, {
      method: 'PUT',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: sourceUrl }),
    })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as { url?: unknown } | null
    return isHttpsUrl(data?.url) ? data.url : `${normalizedTarget}/${cleanHash}`
  } catch {
    return null
  }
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
  const cleanSha = sha256.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(cleanSha)) {
    throw new Error('Invalid Blossom SHA-256 hash')
  }
  const authHeader = await buildAuthHeader('delete', cleanSha, loginMethod, server)
  const endpoint = server.replace(/\/+$/, '') + '/' + cleanSha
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
  const authHeader = await buildAuthHeader('list', null, loginMethod, server)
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
