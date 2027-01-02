// NIP-46 (Nostr Connect / remote signer), integrazione.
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
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { Event, EventTemplate } from 'nostr-tools'
import type { LoginMethod } from '../../store/authStore'
import { useDebugStore } from '../../store/debugStore'
import { sealWithPasskey, openWithPasskey, type PasskeySealed } from '../auth/passkey'
import { t } from '../../i18n'
import { legaEventoAllaRichiesta } from './nip46Legame'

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
// Relay di default per il flusso nostrconnect://, il signer vi si collega
// leggendo l'URI generato da noi.
const NOSTRCONNECT_RELAYS = ['wss://relay.nsec.app']
// Permessi richiesti al signer remoto.
//
// Vale per ogni kind che Flectos firma CON LA CHIAVE DELL'UTENTE. Non ci vanno
// il gift wrap (1059) ne' l'involucro delle chiamate (21059): quelli sono
// firmati con una chiave effimera monouso generata al momento, e chiedere il
// permesso per loro sarebbe chiedere piu' del necessario. Non ci vanno nemmeno
// i rumor (14, 15, 7, 5): non sono firmati affatto, e' il seal a esserlo.
//
// Perche' l'elenco conta: i permessi si dichiarano UNA volta sola, al connect.
// Un kind che manca non produce un errore di permesso comprensibile, produce
// una firma rifiutata a meta' di un'operazione, e per l'utente e' "una funzione
// che non va", senza indizi. Mancavano dodici kind su diciotto.
//
// Niente `sign_event` in bianco, di proposito: un signer che approva tutto una
// volta sola non e' piu' un signer. La granularita' e' il motivo per cui questo
// elenco esiste, ed e' anche il motivo per cui va tenuto aggiornato a mano.
const KIND_FIRMATI: ReadonlyArray<readonly [number, string]> = [
  [0, 'profilo (kind:0)'],
  [13, 'seal NIP-59'],
  [1060, 'messaggio di gruppo Tipo B'],
  [10000, 'mute list NIP-51, sincronizzazione dei blocchi'],
  [10050, 'relay list per i DM NIP-17'],
  [10063, 'lista server Blossom BUD-03'],
  [22242, 'AUTH relay NIP-42'],
  [24242, 'auth upload Blossom, media E2EE, Drive, backup'],
  [25050, 'chiamata: offer'],
  [25051, 'chiamata: answer'],
  [25052, 'chiamata: ICE candidate'],
  [25053, 'chiamata: hangup'],
  [25054, 'chiamata: reject'],
  [25055, 'chiamata: rinegoziazione'],
  [27235, 'HTTP auth NIP-98'],
  [30000, 'rubrica NIP-51'],
  [30078, 'NIP-78: puntatori Drive e backup, soprannomi, escrow DB-key'],
  [39100, 'metadati di gruppo'],
  [39101, 'elenco membri di gruppo'],
]

const PERMS = [
  'nip44_encrypt',
  'nip44_decrypt',
  ...KIND_FIRMATI.map(([k]) => `sign_event:${k}`),
]

/** Esportati per il test che tiene l'elenco agganciato a cio' che si firma. */
export const NIP46_PERMS = PERMS
export const NIP46_KIND_FIRMATI = KIND_FIRMATI

let activeBunker: BunkerSigner | null = null
let activePool: SimplePool | null = null

function destroyActivePool(): void {
  try {
    activePool?.destroy?.()
  } catch {
    // pool già morto: ignora
  }
  activePool = null
}

// Timeout per ogni operazione NIP-46 reale (sign/encrypt/decrypt).
const PER_ATTEMPT_TIMEOUT_MS = 10_000

// Modello di recovery (vedi ensureHealthy / withRecovery).
//
// I log lo provano: dopo ~45s di idle il canale del bunker muore SECCO, anche
// get_public_key va in timeout. Non è una race probabilistica: è la WebSocket verso
// relay.nsec.app diventata zombie (TCP morto senza evento close), che né enablePing né
// enableReconnect rianimano perché riusano lo stesso pool. L'UNICA cosa sempre affidabile
// è il connect, che costruisce un POOL NUOVO → quindi ricostruiamo pool+signer da zero.
//
// MA: invio e ricezione lanciano molte operazioni CONCORRENTI sullo stesso bunker. Se
// ognuna ricostruisce/riabbona per conto suo si sabotano a vicenda (i log #4 lo mostrano:
// retry concorrenti distruggevano la sub del pool appena ricostruito). Quindi la recovery
// è SERIALIZZATA: una sola ricostruzione condivisa (healthPromise) che tutte aspettano.
const HEALTH_TIMEOUT_MS = 7_000
// Tentativi di get_public_key sul pool APPENA ricostruito (la connessione fresca può
// perdere un giro per la race NIP-42 AUTH; il sendRequest successivo si ri-abbona da solo).
const WARM_REBUILD_ATTEMPTS = 3
// Finestra entro cui il canale è considerato "sano" senza ri-verificare, per non fare un
// healthcheck a ogni singola operazione di un invio/burst.
const HEALTHY_TTL_MS = 2_500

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

// Bunker corrente. Le operazioni lo leggono DINAMICAMENTE: dopo una ricostruzione usano
// subito il pool nuovo, senza catturare un'istanza stantia in una closure.
function currentBunker(): BunkerSigner {
  if (!activeBunker) throw new Error(t('nostr.error.nip46SessionInactive'))
  return activeBunker
}

// Round-trip reale di get_public_key per verificare che il canale risponda (azzera
// cachedPubKey, altrimenti BunkerSigner ritorna dalla cache senza interrogare il bunker).
// NIENTE forceResubscribe qui: mutare subCloser mentre altre operazioni concorrenti usano
// lo stesso bunker scatenava il sabotaggio reciproco. Su un pool fresco basta riprovare:
// BunkerSigner.sendRequest si ri-abbona da solo se la sub è caduta.
async function tryWarm(bunker: BunkerSigner, attempts: number): Promise<boolean> {
  const internal = bunker as unknown as { cachedPubKey?: string }
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      internal.cachedPubKey = undefined
      await withTimeout('healthcheck get_public_key', bunker.getPublicKey(), HEALTH_TIMEOUT_MS)
      return true
    } catch {
      // riprova senza toccare la subscription
    }
  }
  return false
}

// Ricostruisce activeBunker con un POOL NUOVO (nuova WebSocket verso relay.nsec.app),
// replicando il connect, l'unica operazione dimostrabilmente sempre affidabile. Riusa la
// clientSecretKey salvata → noauth ha già il grant per quella key, niente nuovo prompt.
// Distrugge il vecchio pool zombie (BunkerSigner.close chiude solo la sub, non il pool).
// Chiamata SOLO dentro ensureHealthy → mai concorrente con sé stessa.
async function rebuildActiveBunker(): Promise<boolean> {
  // SOLO dalla memoria: questa gira dentro il recovery automatico, non deve mai
  // far comparire un prompt biometrico a metà di un invio.
  const session = sessionCache
  if (!session) return false
  const gen = bunkerGen
  let pool: ReturnType<typeof makeBunkerPool> | null = null
  try {
    const { clientSecretKey, bp } = session
    const sk = hexToBytes(clientSecretKey)
    pool = makeBunkerPool(sk)
    const old = activeBunker
    const bunker = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl, pool })
    if (gen !== bunkerGen) {
      try { pool.destroy() } catch { /* noop */ }
      try { bunker.close().catch(() => {}) } catch { /* noop */ }
      return false
    }
    activeBunker = bunker
    destroyActivePool()
    activePool = pool
    try {
      ;(old as unknown as { pool?: { destroy?: () => void } } | null)?.pool?.destroy?.()
    } catch {
      // pool già morto: ignora
    }
    return await tryWarm(bunker, WARM_REBUILD_ATTEMPTS)
  } catch {
    try { pool?.destroy() } catch { /* noop */ }
    return false
  }
}

// Salute condivisa del canale. UNA sola riconnessione alla volta: tutte le operazioni
// concorrenti (invio E ricezione) aspettano la stessa Promise invece di ricostruire
// ognuna per conto suo, questo elimina il sabotaggio reciproco dei log #4.
let bunkerGen = 0
let healthPromise: Promise<boolean> | null = null
let lastHealthyAt = 0
function markHealthy(gen: number = bunkerGen): void {
  if (gen === bunkerGen) lastHealthyAt = Date.now()
}

async function ensureHealthy(): Promise<boolean> {
  if (Date.now() - lastHealthyAt < HEALTHY_TTL_MS) return true
  if (healthPromise) return healthPromise
  const gen = bunkerGen
  const p = (async () => {
    if (await tryWarm(currentBunker(), 1)) { markHealthy(gen); return gen === bunkerGen }
    if (gen !== bunkerGen) return false
    nip46log('error', 'canale NIP-46 non risponde, ricostruisco la connessione da zero (nuovo pool)')
    const ok = await rebuildActiveBunker()
    if (ok && gen === bunkerGen) { markHealthy(gen); nip46log('info', 'connessione NIP-46 ricostruita') }
    else if (gen === bunkerGen) nip46log('error', 'ricostruzione non riuscita')
    return ok && gen === bunkerGen
  })().finally(() => {
    if (healthPromise === p) healthPromise = null
  })
  healthPromise = p
  return p
}

// Esegue un'operazione NIP-46 leggendo SEMPRE il bunker corrente. Su fallimento innesca
// UNA riconnessione condivisa (ensureHealthy) e riprova una volta sul pool nuovo.
async function withRecovery<T>(label: string, op: (b: BunkerSigner) => Promise<T>): Promise<T> {
  try {
    const r = await withTimeout(label, op(currentBunker()))
    markHealthy()
    return r
  } catch (err) {
    const ok = await ensureHealthy()
    if (!ok) throw err
    const r = await withTimeout(label, op(currentBunker()))
    markHealthy()
    return r
  }
}

/**
 * Toglie il segreto di pairing da un auth_url prima che finisca in un log.
 *
 * Il gruppo catturato deve essere la CHIAVE, non il valore: la versione
 * precedente catturava `([?&]secret=[^&]*)`, cioè `$1` conteneva anche il
 * segreto, e la sostituzione gli appendeva i puntini invece di rimuoverlo.
 * Il risultato finisce in `debugStore.nip46Logs`, e SettingsPanel offre un
 * bottone "Copia log": la redazione fallita usciva esattamente nel punto in cui
 * un utente incolla i log a qualcun altro.
 *
 * Esportata per i test: era invisibile e per questo è rimasta rotta.
 */
export function redactAuthUrl(url: string): string {
  return url.replace(/([?&]secret=)[^&]*/gi, '$1…').slice(0, 80)
}

// Il bunker richiede approvazione esplicita: apriamo l'auth_url per l'utente.
function openAuthUrl(url: string): void {
  const safe = redactAuthUrl(url)
  // #10: l'auth_url arriva dal bunker (NIP-46, non fidato). Apriamo SOLO https://
  //, mai javascript:/data:/blob: o schemi arbitrari (esecuzione script / phishing).
  if (!/^https:\/\//i.test(url)) {
    nip46log('error', `⚠️ auth_url con schema non consentito, ignorato: ${safe}`)
    return
  }
  nip46log('error', `⚠️ auth_url: ${safe}`)
  useDebugStore.getState().setNip46AuthPending(true)
  window.open(url, '_blank', 'noopener,noreferrer')
}

// #5, la sessione NIP-46 (clientSecretKey effimera + BunkerPointer) NON va su
// disco in chiaro: chi la legge (XSS, accesso al profilo browser) può far firmare
// eventi a tuo nome finché il grant è valido. Non possiamo cifrarla con la DB key
// at-rest perché per i login NIP-46 quella è in escrow presso il signer stesso →
// dipendenza circolare. Base indipendente: il PRF della passkey.
// Strategia: la sessione vive SEMPRE in memoria; su disco solo la versione
// sigillata dalla passkey. Senza PRF non si persiste affatto (memoria sola,
// riconnessione al bunker dopo un reload), mai plaintext.
interface Nip46Session {
  clientSecretKey: string
  bp: BunkerPointer
}
let sessionCache: Nip46Session | null = null

async function persist(clientSecretKey: Uint8Array, bp: BunkerPointer): Promise<void> {
  sessionCache = { clientSecretKey: bytesToHex(clientSecretKey), bp }
  try {
    const sealed = await sealWithPasskey(JSON.stringify(sessionCache))
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 2, ...sealed }))
  } catch {
    // Niente passkey/PRF (o biometrico rifiutato): nessuna persistenza su disco.
    localStorage.removeItem(STORAGE_KEY)
  }
}

/**
 * Sessione corrente: memoria se già caricata, altrimenti dal disco. Il blob v2 è
 * sigillato dalla passkey → richiede il biometrico. Un blob LEGACY in chiaro viene
 * caricato in memoria e subito RIMOSSO dal disco (elimina l'esposizione); tornerà
 * persistito, sigillato, al prossimo persist().
 */
async function loadSession(): Promise<Nip46Session | null> {
  if (sessionCache) return sessionCache
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (parsed.v === 2) {
      const json = await openWithPasskey(parsed as unknown as PasskeySealed)
      sessionCache = JSON.parse(json) as Nip46Session
      return sessionCache
    }
    sessionCache = { clientSecretKey: parsed.clientSecretKey as string, bp: parsed.bp as BunkerPointer }
    localStorage.removeItem(STORAGE_KEY)
    console.debug('[NIP-46] sessione legacy in chiaro migrata in memoria e rimossa dal disco')
    return sessionCache
  } catch {
    return null
  }
}

/**
 * Firma un template e VERIFICA che l'evento restituito sia quello richiesto, per
 * questa identità (FL-31).
 *
 * `BunkerSigner` garantisce che la risposta venga dal bunker giusto e che
 * corrisponda all'`id` della richiesta: non garantisce che l'evento firmato sia
 * QUELLO che abbiamo chiesto. Il signer è un'app di terzi scelta dall'utente, e
 * la sua risposta non è verificabile da fuori: senza questo controllo un evento
 * diverso — altro kind, altro content, o un'altra chiave — verrebbe pubblicato
 * come la richiesta che credevamo di aver fatto. Vedi `nip46Legame.ts` per cosa
 * si accetta e cosa no.
 *
 * Esportata per il test: è la parte che decide, e si prova con un bunker finto.
 */
export async function firmaLegata(b: BunkerSigner, template: EventTemplate): Promise<Event> {
  const attesa = await b.getPublicKey()
  const firmato = (await b.signEvent(template)) as Event
  const esito = legaEventoAllaRichiesta(template, firmato, attesa)
  if (!esito.ok) {
    // Fail-closed: pubblicare un evento che non è quello richiesto è peggio che
    // non pubblicare niente, perché nessuno se ne accorgerebbe.
    throw new Error(t('auth.error.nip46ResponseMismatch', { campo: esito.motivo }))
  }
  return firmato
}

// Signer NIP-46 condiviso (un'unica istanza per invio E ricezione). Ogni operazione legge
// il bunker corrente via currentBunker() e passa per withRecovery, così la riconnessione
// è condivisa e nessuna operazione cattura un pool stantio.
const remoteSigner: NostrSigner = {
  getPublicKey: () => currentBunker().getPublicKey(),
  // FL-31: la risposta si LEGA alla richiesta (vedi `firmaLegata`).
  signEvent: (template) => withRecovery('sign_event', (b) => firmaLegata(b, template)),
  nip44: {
    encrypt: (pubkey, plaintext) => withRecovery('nip44_encrypt', (b) => b.nip44Encrypt(pubkey, plaintext)),
    decrypt: (pubkey, ciphertext) => withRecovery('nip44_decrypt', (b) => b.nip44Decrypt(pubkey, ciphertext)),
  },
}

// Login via bunker:// URL o indirizzo NIP-05. Ritorna la pubkey reale dell'utente.
export async function connectBunker(input: string): Promise<string> {
  const bp = await parseBunkerInput(input.trim())
  if (!bp) throw new Error('bunker:// o indirizzo NIP-05 non valido')
  const sk = generateSecretKey()
  const pool = makeBunkerPool(sk)
  const bunker = BunkerSigner.fromBunker(sk, bp, { onauth: openAuthUrl, pool })
  // IMPORTANTE: connect() di nostr-tools NON passa i permessi → il signer poi
  // chiede approvazione per OGNI firma (incl. i ~10 AUTH NIP-42 kind:22242 dei
  // relay), che su iOS restano appesi nell'app del signer → i relay non
  // agganciano. Inviamo connect CON la lista permessi: il signer concede tutto
  // in un'unica approvazione e le firme successive non si bloccano più.
  try {
    await bunker.sendRequest('connect', [bp.pubkey, bp.secret || '', PERMS.join(',')])
    const pubkey = await bunker.getPublicKey()
    activeBunker?.close().catch(() => {})
    destroyActivePool()
    activeBunker = bunker
    activePool = pool
    persist(sk, bunker.bp)
    return pubkey
  } catch (err) {
    bunker.close().catch(() => {})
    try { pool.destroy?.() } catch { /* noop */ }
    throw err
  }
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
    const pool = makeBunkerPool(sk)
    try {
      const bunker = await BunkerSigner.fromURI(sk, uri, { onauth: openAuthUrl, pool })
      const pubkey = await bunker.getPublicKey()
      activeBunker?.close().catch(() => {})
      destroyActivePool()
      activeBunker = bunker
      activePool = pool
      persist(sk, bunker.bp)
      return pubkey
    } catch (err) {
      try { pool.destroy?.() } catch { /* noop */ }
      throw err
    }
  })()
  return { uri, connected }
}

// Ricostruisce il bunker dalla sessione persistita (chiamata al reload).
// Async: un blob sigillato richiede il biometrico per essere aperto. Senza sessione
// (o con biometrico rifiutato) l'utente rifà il login col bunker.
export async function restoreBunkerSession(): Promise<boolean> {
  const gen = ++bunkerGen
  healthPromise = null
  let pool: ReturnType<typeof makeBunkerPool> | null = null
  try {
    const session = await loadSession()
    if (!session || gen !== bunkerGen) return false
    const sk = hexToBytes(session.clientSecretKey)
    pool = makeBunkerPool(sk)
    const bunker = BunkerSigner.fromBunker(sk, session.bp, { onauth: openAuthUrl, pool })
    if (gen !== bunkerGen) {
      try { pool.destroy() } catch { /* noop */ }
      try { bunker.close().catch(() => {}) } catch { /* noop */ }
      return false
    }
    activeBunker?.close().catch(() => {})
    destroyActivePool()
    activeBunker = bunker
    activePool = pool
    return true
  } catch {
    try { pool?.destroy() } catch { /* noop */ }
    if (gen === bunkerGen) localStorage.removeItem(STORAGE_KEY)
    return false
  }
}

export function disconnectBunker(): void {
  bunkerGen++
  healthPromise = null
  activeBunker?.close().catch(() => {})
  activeBunker = null
  destroyActivePool()
  lastHealthyAt = 0
  sessionCache = null // il segreto non deve sopravvivere in memoria al logout
  localStorage.removeItem(STORAGE_KEY)
}

// Restituisce il signer NIP-46 per l'invio. Verifica/ripristina la salute del canale
// PRIMA di restituirlo (riconnessione condivisa: se è già in corso, la aspetta), così le
// operazioni dell'invio partono su un canale sano. Ritorna il signer condiviso, che legge
// sempre il bunker corrente, quindi resta valido anche dopo un'eventuale ricostruzione.
export async function getFreshNip46Signer(): Promise<NostrSigner> {
  if (!activeBunker) throw new Error(t('nostr.error.nip46SessionInactive'))
  nip46log('info', 'getFreshNip46Signer, ensure healthy')
  await ensureHealthy()
  return remoteSigner
}

// Ritorna il signer attivo per i metodi di login "remoti" (chiave non locale).
export function getSigner(loginMethod: LoginMethod): NostrSigner {
  if (loginMethod === 'nip46') {
    if (!activeBunker) throw new Error(t('nostr.error.nip46SessionInactive'))
    return remoteSigner
  }
  // nip07
  if (!window.nostr) throw new Error(t('nostr.error.nip07Unavailable'))
  return window.nostr as unknown as NostrSigner
}

// True per i login in cui la firma/cifratura è delegata a un signer esterno
// (estensione NIP-07 o bunker NIP-46), invece che al Worker con chiave locale.
export function isRemoteLogin(loginMethod: LoginMethod): boolean {
  return loginMethod === 'nip07' || loginMethod === 'nip46'
}
