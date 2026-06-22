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
import { SimplePool, finalizeEvent } from 'nostr-tools'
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

// Crea un pool NIP-46 con NIP-42 AUTH automatica.
// relay.nsec.app invia AUTH challenge sul WebSocket; senza risposta chiude la
// subscription con CLOSED "auth-required:" → le risposte di nsec.app non arrivano
// → listener in pending → 30 s timeout su tutte le operazioni.
// Firmando la challenge con sk (chiave EFFIMERA del canale, non la nsec dell'utente)
// il relay riconosce il client e mantiene la subscription aperta.
function makeBunkerPool(sk: Uint8Array): SimplePool {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new SimplePool({
    automaticallyAuth: (_url: string) =>
      (template: EventTemplate) => Promise.resolve(finalizeEvent(template, sk)),
    // enablePing: mantiene viva la WS verso relay.nsec.app (dummy REQ ogni ~29s)
    // così la subscription autenticata creata al connect non viene droppata per
    // idle → niente cold-restart durante l'uso attivo.
    // enableReconnect: se la WS cade (es. tab in background su mobile), il relay
    // si riconnette e ri-spara le subscription esistenti invece di buttarle.
    enablePing: true,
    enableReconnect: true,
  } as any)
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

// Timeout per OGNI tentativo di operazione NIP-46 (non per l'intera operazione).
// Se il bunker non risponde entro questo tempo, il tentativo fallisce e
// withRetry ne fa partire un altro (vedi sotto).
const PER_ATTEMPT_TIMEOUT_MS = 10_000

// Numero di tentativi per ogni operazione NIP-46.
//
// PERCHÉ il retry — e non solo il timeout:
// BunkerSigner.setupSubscription() (nostr-tools 2.23.5) NON passa onauth alla
// pool.subscribe. Quindi quando relay.nsec.app chiude la subscription del canale
// con CLOSED "auth-required:" (succede quando la REQ parte prima che la NIP-42
// AUTH sia completata su una connessione fresca/riconnessa), il pool NON la
// riapre: la sub muore e subCloser=void 0. automaticallyAuth autentica il relay
// (così la publish passa) ma la risposta del bunker arriva a una subscription che
// non esiste più → timeout.
//
// Il primo tentativo "a freddo" perde la risposta MA autentica il relay; tra un
// tentativo e l'altro forziamo la ri-subscription (forceResubscribe) così il
// tentativo successivo si abbona su un relay già autenticato e la sub regge —
// esattamente il modo in cui il connect iniziale si auto-guarisce facendo più
// round-trip di fila.
const MAX_ATTEMPTS = 3

// Warm-up prima di un invio (vedi ensureBunkerWarm).
//
// I log lo provano: dopo ~45s di idle il canale del bunker muore SECCO — anche
// get_public_key va in timeout, e 7 ri-subscription forzate in 70s non recuperano
// nulla. Non è una race probabilistica: è la WebSocket verso relay.nsec.app diventata
// zombie (TCP morto senza evento close), che né enablePing né enableReconnect né
// forceResubscribe rianimano perché riusano lo stesso pool. L'UNICA cosa sempre
// affidabile è il connect, che costruisce un POOL NUOVO. Quindi: un tentativo rapido
// sul canale esistente, e se non risponde si ricostruisce pool+signer da zero.
const WARM_TIMEOUT_MS = 8_000
// Tentativi sul canale ESISTENTE prima di decidere che è morto e ricostruire.
const WARM_QUICK_ATTEMPTS = 2
// Tentativi sul canale APPENA RICOSTRUITO (connessione fresca: può servire un giro
// per assorbire la race NIP-42 AUTH, come fa il connect iniziale).
const WARM_REBUILD_ATTEMPTS = 3

function nip46log(level: 'info' | 'error', text: string): void {
  if (level === 'error') console.error(`[NIP-46] ${text}`)
  else console.log(`[NIP-46] ${text}`)
  useDebugStore.getState().logNip46(level, text)
}

async function withTimeout<T>(label: string, promise: Promise<T>, timeoutMs = PER_ATTEMPT_TIMEOUT_MS): Promise<T> {
  nip46log('info', `→ ${label}`)
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    promise.then(r => {
      clearTimeout(timer)
      // Operazione completata: nsec.app ha risposto, l'auth è stata concessa.
      useDebugStore.getState().setNip46AuthPending(false)
      nip46log('info', `✓ ${label}`)
      return r
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        nip46log('error', `✗ TIMEOUT ${label} (${timeoutMs}ms)`)
        reject(new Error(`NIP-46 timeout: ${label}`))
      }, timeoutMs)
    }),
  ])
}

// Forza la chiusura della subscription del canale NIP-46 così che il prossimo
// sendRequest la ricrei (BunkerSigner: `if (!this.subCloser) this.setupSubscription()`).
// Necessario tra un retry e l'altro: la sub potrebbe essere morta per auth-required
// (subCloser=void 0) oppure stantia su una WS caduta silenziosamente (subCloser
// ancora truthy). Azzerando subCloser garantiamo una ri-subscription pulita su un
// relay nel frattempo autenticato da automaticallyAuth.
function forceResubscribe(bunker: BunkerSigner): void {
  const internal = bunker as unknown as { subCloser?: { close: () => void } }
  try {
    internal.subCloser?.close()
  } catch {
    // WS già morta: la CLOSE non parte, ma azzeriamo comunque subCloser sotto.
  }
  internal.subCloser = undefined
}

// Verifica che il canale risponda con un round-trip reale di get_public_key (azzera
// cachedPubKey, altrimenti BunkerSigner ritorna dalla cache senza interrogare il bunker).
// Tra un tentativo e l'altro riapre la subscription. Ritorna true se il bunker risponde.
async function tryWarm(bunker: BunkerSigner, attempts: number): Promise<boolean> {
  const internal = bunker as unknown as { cachedPubKey?: string }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      internal.cachedPubKey = undefined
      await withTimeout('warmup get_public_key', bunker.getPublicKey(), WARM_TIMEOUT_MS)
      return true
    } catch {
      if (attempt < attempts) forceResubscribe(bunker)
    }
  }
  return false
}

// Ricostruisce activeBunker con un POOL NUOVO (nuova WebSocket verso relay.nsec.app),
// replicando il connect — l'unica operazione dimostrabilmente sempre affidabile.
// Dopo idle la WS del pool diventa zombie e né reconnect né forceResubscribe la
// rianimano: l'unico rimedio è buttare il pool e rifarlo da zero. Riusa la stessa
// clientSecretKey salvata → noauth ha già il grant per quella key, niente nuovo prompt.
// Distrugge esplicitamente il vecchio pool (BunkerSigner.close chiude solo la sub).
async function rebuildActiveBunker(): Promise<BunkerSigner | null> {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const { clientSecretKey, bp } = JSON.parse(raw) as {
      clientSecretKey: string
      bp: BunkerPointer
    }
    const sk = hexToBytes(clientSecretKey)
    const old = activeBunker
    const bunker = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl, pool: makeBunkerPool(sk) })
    activeBunker = bunker
    try {
      ;(old as unknown as { pool?: { destroy?: () => void } } | null)?.pool?.destroy?.()
    } catch {
      // pool già morto: ignora
    }
    return (await tryWarm(bunker, WARM_REBUILD_ATTEMPTS)) ? bunker : null
  } catch {
    return null
  }
}

// Porta il canale allo stato "caldo+autenticato" PRIMA dell'invio. Prima prova rapida
// sul canale esistente; se non risponde (zombie dopo idle) ricostruisce pool+signer da
// zero. Non lancia: in caso di fallimento totale l'invio viene tentato comunque.
async function ensureBunkerWarm(): Promise<void> {
  if (!activeBunker) throw new Error('Sessione NIP-46 non attiva — riaccedi')
  if (await tryWarm(activeBunker, WARM_QUICK_ATTEMPTS)) return
  nip46log('error', 'canale NIP-46 non risponde — ricostruisco la connessione da zero (nuovo pool)')
  if (await rebuildActiveBunker()) {
    nip46log('info', 'connessione NIP-46 ricostruita')
    return
  }
  nip46log('error', 'ricostruzione non riuscita — provo comunque l\'invio')
}

// Esegue un'operazione NIP-46 con timeout per-tentativo e retry (vedi MAX_ATTEMPTS).
// `op` DEVE creare una Promise nuova a ogni chiamata (es. () => bunker.nip44Encrypt(...)),
// perché è la chiamata stessa a (ri)abbonare e ri-pubblicare la richiesta.
async function withRetry<T>(label: string, op: () => Promise<T>): Promise<T> {
  let lastErr: unknown
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await withTimeout(label, op())
    } catch (err) {
      lastErr = err
      if (attempt < MAX_ATTEMPTS && activeBunker) {
        nip46log('error', `↻ ${label}: riapro la subscription e riprovo (${attempt + 1}/${MAX_ATTEMPTS})`)
        forceResubscribe(activeBunker)
      }
    }
  }
  throw lastErr
}

// Il bunker richiede approvazione esplicita: apriamo l'auth_url per l'utente.
function openAuthUrl(url: string): void {
  const safe = url.replace(/([?&]secret=[^&]*)/, '$1…').slice(0, 80)
  nip46log('error', `⚠️ auth_url: ${safe}`)
  useDebugStore.getState().setNip46AuthPending(true)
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
    signEvent: (t) => withRetry('sign_event', () => bunker.signEvent(t) as Promise<Event>),
    nip44: {
      encrypt: (pubkey, plaintext) => withRetry('nip44_encrypt', () => bunker.nip44Encrypt(pubkey, plaintext)),
      decrypt: (pubkey, ciphertext) => withRetry('nip44_decrypt', () => bunker.nip44Decrypt(pubkey, ciphertext)),
    },
  }
}

// Login via bunker:// URL o indirizzo NIP-05. Ritorna la pubkey reale dell'utente.
export async function connectBunker(input: string): Promise<string> {
  const bp = await parseBunkerInput(input.trim())
  if (!bp) throw new Error('bunker:// o indirizzo NIP-05 non valido')
  const sk = generateSecretKey()
  const bunker = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl, pool: makeBunkerPool(sk) })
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
    const bunker = await BunkerSigner.fromURI(sk, uri, { onauth: openAuthUrl, pool: makeBunkerPool(sk) })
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
    const sk = hexToBytes(clientSecretKey)
    activeBunker = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl, pool: makeBunkerPool(sk) })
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

// Restituisce il signer NIP-46 attivo per l'invio messaggi.
//
// USA activeBunker — non crea una nuova istanza BunkerSigner.
//
// Motivo: fresh signer e activeBunker condividono la stessa clientSecretKey → stessa
// filter sulla subscription di relay.nsec.app (kinds:[24133], #p:[clientPubkey]).
// Il relay consegna le risposte di nsec.app alla subscription di activeBunker (già
// attiva). Se si crea un fresh signer, le risposte arrivano comunque ad activeBunker
// e il fresh signer non le vede mai → listener in pending → 30 s timeout.
//
// BunkerSigner.sendRequest gestisce già la subscription stantia:
//   if (!this.subCloser) this.setupSubscription()
// quindi activeBunker si ri-abbona automaticamente se necessario, senza creare una
// nuova sessione che nsec.app non riconosce.
export async function getFreshNip46Signer(): Promise<NostrSigner> {
  if (!activeBunker) throw new Error('Sessione NIP-46 non attiva — riaccedi')
  nip46log('info', 'getFreshNip46Signer — using activeBunker')
  // Scalda il canale PRIMA di restituire il signer; se è morto (zombie dopo idle)
  // ensureBunkerWarm ricostruisce pool+signer e aggiorna activeBunker.
  await ensureBunkerWarm()
  if (!activeBunker) throw new Error('Sessione NIP-46 non attiva — riaccedi')
  return adapt(activeBunker)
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
