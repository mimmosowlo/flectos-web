// NIP-46 (Nostr Connect / remote signer) — integrazione.
//
// Architettura: BunkerSigner di nostr-tools espone le stesse operazioni che
// flectos già delega a window.nostr per NIP-07 (getPublicKey, signEvent,
// nip44 encrypt/decrypt). Quindi NIP-46 è "NIP-07 remoto": qui adattiamo il
// BunkerSigner alla stessa forma di window.nostr e instradiamo i due metodi di
// login "remoti" (nip07 | nip46) tramite getSigner().
//
// La chiave dell'identità NON tocca mai flectos: vive nel signer remoto. In
// localStorage salviamo solo la clientSecretKey EFFIMERA del canale verso il
// bunker (non è la nsec dell'utente) + il BunkerPointer, per riconnetterci al
// reload senza ri-accoppiare.

import {
  BunkerSigner,
  parseBunkerInput,
  createNostrConnectURI,
  type BunkerPointer,
} from 'nostr-tools/nip46'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
import type { Event, EventTemplate } from 'nostr-tools'
import type { LoginMethod } from '../../store/authStore'
import { useDebugStore } from '../../store/debugStore'

// Interfaccia signer comune a NIP-07 (window.nostr) e NIP-46 (bunker remoto).
export interface NostrSigner {
  getPublicKey(): Promise<string>
  signEvent(template: EventTemplate): Promise<Event>
  nip44: {
    encrypt(pubkey: string, plaintext: string): Promise<string>
    decrypt(pubkey: string, ciphertext: string): Promise<string>
  }
}

const STORAGE_KEY = 'flectos-nip46'
// Relay di default per il flusso nostrconnect:// — il signer vi si collega
// leggendo l'URI generato da noi.
const NOSTRCONNECT_RELAYS = ['wss://relay.nsec.app']
// Permessi richiesti al signer: NIP-44 + firma dei kind usati da flectos
// (1059 gift wrap, 13 seal, 1060 gruppo Tipo B, 10050 relay list, 27235 HTTP
// auth NIP-96, 22242 AUTH relay NIP-42).
const PERMS = [
  'nip44_encrypt', 'nip44_decrypt',
  'sign_event:1059', 'sign_event:13', 'sign_event:1060',
  'sign_event:10050', 'sign_event:27235', 'sign_event:22242',
]

let activeBunker: BunkerSigner | null = null

// Timeout per ogni singola operazione NIP-46 (encrypt/sign). Senza questo,
// se il bunker non risponde (es. CLOSED ricevuto sul relay tra un messaggio e
// l'altro e la nuova subscription non si registra in tempo), la Promise resta
// appesa per sempre bloccando la UI.
const REQUEST_TIMEOUT_MS = 30_000

function nip46log(level: 'info' | 'error', text: string): void {
  if (level === 'error') console.error(`[NIP-46] ${text}`)
  else console.log(`[NIP-46] ${text}`)
  useDebugStore.getState().logNip46(level, text)
}

async function withTimeout<T>(label: string, promise: Promise<T>): Promise<T> {
  nip46log('info', `→ ${label}`)
  return Promise.race([
    promise.then(r => { nip46log('info', `✓ ${label}`); return r }),
    new Promise<never>((_, reject) =>
      setTimeout(() => {
        nip46log('error', `✗ TIMEOUT ${label} (${REQUEST_TIMEOUT_MS}ms)`)
        reject(new Error(`NIP-46 timeout: ${label}`))
      }, REQUEST_TIMEOUT_MS)
    ),
  ])
}

// Il bunker richiede approvazione esplicita: apriamo l'auth_url per l'utente.
function openAuthUrl(url: string): void {
  const safe = url.replace(/([?&]secret=[^&]*)/, '$1…').slice(0, 80)
  nip46log('error', `⚠️ auth_url: ${safe}`)
  window.open(url, '_blank', 'noopener,noreferrer')
}

function persist(clientSecretKey: Uint8Array, bp: BunkerPointer): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ clientSecretKey: bytesToHex(clientSecretKey), bp })
  )
}

function adapt(bunker: BunkerSigner): NostrSigner {
  return {
    getPublicKey: () => bunker.getPublicKey(),
    signEvent: (t) => withTimeout('sign_event', bunker.signEvent(t) as Promise<Event>),
    nip44: {
      encrypt: (pubkey, plaintext) => withTimeout('nip44_encrypt', bunker.nip44Encrypt(pubkey, plaintext)),
      decrypt: (pubkey, ciphertext) => withTimeout('nip44_decrypt', bunker.nip44Decrypt(pubkey, ciphertext)),
    },
  }
}

// Login via bunker:// URL o indirizzo NIP-05. Ritorna la pubkey reale dell'utente.
export async function connectBunker(input: string): Promise<string> {
  const bp = await parseBunkerInput(input.trim())
  if (!bp) throw new Error('bunker:// o indirizzo NIP-05 non valido')
  const sk = generateSecretKey()
  const bunker = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl })
  // IMPORTANTE: connect() di nostr-tools NON passa i permessi → il signer poi
  // chiede approvazione per OGNI firma (incl. i ~10 AUTH NIP-42 kind:22242 dei
  // relay), che su iOS restano appesi nell'app del signer → i relay non
  // agganciano. Inviamo connect CON la lista permessi: il signer concede tutto
  // in un'unica approvazione e le firme successive non si bloccano più.
  await bunker.sendRequest('connect', [bp.pubkey, bp.secret || '', PERMS.join(',')])
  const pubkey = await bunker.getPublicKey()
  activeBunker = bunker
  persist(sk, bunker.bp)
  return pubkey
}

// Flusso nostrconnect://: genera l'URI da mostrare (link/QR) e una Promise che
// si risolve con la pubkey quando il signer si collega.
export function startNostrConnect(): { uri: string; connected: Promise<string> } {
  const sk = generateSecretKey()
  const clientPubkey = getPublicKey(sk)
  const secret = bytesToHex(generateSecretKey())
  const uri = createNostrConnectURI({
    clientPubkey,
    relays: NOSTRCONNECT_RELAYS,
    secret,
    perms: PERMS,
    name: 'FLECTOS',
  })
  const connected = (async () => {
    const bunker = await BunkerSigner.fromURI(sk, uri, { onauth: openAuthUrl })
    const pubkey = await bunker.getPublicKey()
    activeBunker = bunker
    persist(sk, bunker.bp)
    return pubkey
  })()
  return { uri, connected }
}

// Ricostruisce il bunker dalla sessione persistita (chiamata al reload).
export function restoreBunkerSession(): boolean {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return false
  try {
    const { clientSecretKey, bp } = JSON.parse(raw) as {
      clientSecretKey: string
      bp: BunkerPointer
    }
    activeBunker = BunkerSigner.fromBunker(hexToBytes(clientSecretKey), bp, { onauth: openAuthUrl })
    return true
  } catch {
    localStorage.removeItem(STORAGE_KEY)
    return false
  }
}

export function disconnectBunker(): void {
  activeBunker?.close().catch(() => {})
  activeBunker = null
  localStorage.removeItem(STORAGE_KEY)
}

// Crea un BunkerSigner fresco per ogni invio messaggio e lo "scalda" con connect.
//
// Perché fresh + connect?
// 1. Fresh: evita stati stantii (subscription CLOSED, WebSocket drop) sull'activeBunker
//    tra un messaggio e l'altro. Su una nuova WebSocket la catena .then() di subscribe
//    viene registrata PRIMA di quella di publish → REQ arriva al relay prima dell'EVENT.
// 2. connect: nsec.app richiede che ogni nuova sessione WebSocket si presenti con
//    connect prima di rispondere ad altre richieste (nip44_encrypt, sign_event, …).
//    Senza connect, il bunker ignora le richieste o invia auth_url e il listener rimane
//    in pending fino al timeout di 30 s. Il connect NON chiede re-approvazione se il
//    clientPubkey è già approvato: nsec.app risponde immediatamente con ack.
export async function getFreshNip46Signer(): Promise<NostrSigner> {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) throw new Error('Sessione NIP-46 non attiva — riaccedi')
  const { clientSecretKey, bp } = JSON.parse(raw) as {
    clientSecretKey: string
    bp: BunkerPointer
  }
  const sk = hexToBytes(clientSecretKey)
  nip46log('info', `getFreshNip46Signer — relay:${bp.relays[0] ?? '?'} secret:${bp.secret ? 'yes' : 'no'}`)
  const fresh = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl })
  // Warmup: invia connect per far riconoscere la sessione a nsec.app.
  // sendRequest('connect', ...) non passa i permessi: sono già approvati dal login.
  await withTimeout('connect', fresh.sendRequest('connect', [bp.pubkey, bp.secret || '']))
  nip46log('info', 'connect warmup OK')
  // Aggiorna activeBunker così le decrypt degli incoming usano un'istanza valida.
  activeBunker = fresh
  return adapt(fresh)
}

// Ritorna il signer attivo per i metodi di login "remoti" (chiave non locale).
export function getSigner(loginMethod: LoginMethod): NostrSigner {
  if (loginMethod === 'nip46') {
    if (!activeBunker) throw new Error('Sessione NIP-46 non attiva — riaccedi')
    return adapt(activeBunker)
  }
  // nip07
  if (!window.nostr) throw new Error('Estensione NIP-07 non disponibile')
  return window.nostr as unknown as NostrSigner
}

// True per i login in cui la firma/cifratura è delegata a un signer esterno
// (estensione NIP-07 o bunker NIP-46), invece che al Worker con chiave locale.
export function isRemoteLogin(loginMethod: LoginMethod): boolean {
  return loginMethod === 'nip07' || loginMethod === 'nip46'
}
