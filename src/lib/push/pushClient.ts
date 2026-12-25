// Client Web Push (Fase 3): sottoscrive il browser al push e registra la
// subscription sul gateway (firmata NIP-98). unsubscribe fa l'inverso.
// Il push è vuoto: il service worker (src/sw.ts) mostra una notifica generica.

import { createNip98AuthEvent, createNip98AuthEventNip07 } from '../nostr/nip96'
import { getSigner, getFreshNip46Signer } from '../nostr/remoteSigner'
import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { useRelayStore } from '../../store/relayStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore, type LoginMethod } from '../../store/authStore'
import { isDesktop } from '../desktop/bridge'

export function isPushSupported(): boolean {
  if (isDesktop()) return false
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

// base64url -> Uint8Array (per applicationServerKey).
function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function fetchVapidPublic(): Promise<string | null> {
  const res = await fetch(`${location.origin}/api/push/vapid-public`, { headers: { Accept: 'application/json' } })
  if (!res.ok) return null
  const data = (await res.json()) as { publicKey?: string | null }
  return data.publicKey ?? null
}

async function buildAuthEvent(url: string, method: string, payloadHash: string, loginMethod: LoginMethod): Promise<object> {
  if (loginMethod === 'nip46') return createNip98AuthEventNip07(url, method, await getFreshNip46Signer(), payloadHash)
  if (loginMethod === 'nip07') return createNip98AuthEventNip07(url, method, getSigner('nip07'), payloadHash)
  return createNip98AuthEvent(url, method, payloadHash)
}

async function signedFetch(path: string, method: string, bodyObj: unknown, loginMethod: LoginMethod, guard?: () => boolean): Promise<Response> {
  const url = `${location.origin}${path}`
  const body = JSON.stringify(bodyObj)
  const payloadHash = bytesToHex(sha256(new TextEncoder().encode(body)))
  const authEvent = await buildAuthEvent(url, method, payloadHash, loginMethod)
  if (guard && !guard()) throw new Error('push registration identity or relay selection changed')
  return fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Nostr ${btoa(JSON.stringify(authEvent))}` },
    body,
  })
}

/** True se questo browser è già sottoscritto al push. */
export async function isSubscribed(): Promise<boolean> {
  if (!isPushSupported()) return false
  const reg = await navigator.serviceWorker.ready
  return (await reg.pushManager.getSubscription()) !== null
}

/**
 * Attiva il push: chiede il permesso, sottoscrive il browser (VAPID) e registra
 * la subscription sul gateway. Ritorna false se non supportato / permesso negato /
 * push non configurato lato server.
 */
export async function subscribeToPush(
  loginMethod: LoginMethod,
  /**
   * true (default): questo dispositivo notifica SOLO l'identità attiva, e le
   * registrazioni precedenti sullo stesso endpoint vengono rimosse. false: ogni
   * identità si somma, comodo, ma dice al gateway che condividono un dispositivo.
   */
  exclusive = true,
): Promise<boolean> {
  if (!isPushSupported()) return false
  const owner = useAuthStore.getState().publicKey
  if (!owner) return false
  const current = () => useAuthStore.getState().publicKey === owner && useAuthStore.getState().loginMethod === loginMethod
  if (Notification.permission !== 'granted') {
    if ((await Notification.requestPermission()) !== 'granted') return false
  }
  const vapidPublic = await fetchVapidPublic()
  if (!vapidPublic) return false // push non configurato lato server

  const reg = await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(vapidPublic) as BufferSource }))

  if (!current()) return false
  const relays = selectedPushRelays()
  const snapshot = JSON.stringify(relays)
  const res = await signedFetch('/api/push/register', 'POST', { subscription: sub.toJSON(), exclusive, relays },
    loginMethod, () => current() && JSON.stringify(selectedPushRelays()) === snapshot)
  return res.ok
}

/** Disattiva il push: rimuove la subscription dal browser e dal gateway. */
export async function unsubscribeFromPush(loginMethod: LoginMethod): Promise<void> {
  if (!isPushSupported()) return
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  const endpoint = sub.endpoint
  await sub.unsubscribe().catch(() => {})
  await deleteRegistration(endpoint, loginMethod)
}

/**
 * Invia una notifica push di test al dispositivo corrente tramite il gateway.
 * Con `delaySec > 0` il server risponde subito 202 e manda il ping dopo il ritardo
 * scelto, così l'utente può chiudere o mettere in background la PWA.
 */
export async function sendTestPush(loginMethod: LoginMethod, delaySec = 5): Promise<'scheduled' | 'sent' | 'not_registered' | 'failed'> {
  const endpoint = await currentEndpoint()
  if (!endpoint) return 'not_registered'
  const res = await signedFetch('/api/push/test', 'POST', { endpoint, delaySec }, loginMethod)
  if (res.status === 202) return 'scheduled'
  if (res.ok) return 'sent'
  if (res.status === 404) return 'not_registered'
  return 'failed'
}

/**
 * Endpoint della subscription attiva su questo browser, o null.
 *
 * `getRegistration()` e non `serviceWorker.ready`: `ready` resta in attesa per
 * sempre quando non c'e' un service worker attivo (sviluppo, o primissima
 * visita), e al logout bloccherebbe l'uscita. Qui non serve aspettare: senza
 * registrazione non c'e' nemmeno una subscription da deregistrare.
 */
async function currentEndpoint(): Promise<string | null> {
  if (!isPushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  return sub?.endpoint ?? null
}

/** DELETE firmato della registrazione (pubkey attiva, endpoint) sul gateway. */
async function deleteRegistration(endpoint: string, loginMethod: LoginMethod): Promise<void> {
  await signedFetch('/api/push/register', 'DELETE', { endpoint }, loginMethod).catch(() => {})
}

// Tetto alla deregistrazione al logout: una fetch che resta appesa (rete mobile
// che non risponde) non deve impedire di uscire. La firma e' gia' stata prodotta
// quando scatta, quindi la richiesta puo' arrivare comunque: al massimo la riga
// resta sul gateway qualche secondo in piu'.
const DEREGISTER_TIMEOUT_MS = 3000

/**
 * Rimuove dal gateway la registrazione della pubkey ATTIVA per questo endpoint,
 * lasciando intatta la subscription del browser.
 *
 * FL-50: prima era il server a cancellare, alla registrazione di una nuova
 * identita', le righe di ALTRE pubkey che condividevano l'endpoint. Quella
 * decisione si basava su un valore scelto dal richiedente (l'endpoint), quindi
 * chiunque poteva cancellare la subscription altrui senza possederne la chiave.
 * Ora il server tocca solo la pubkey firmata, e il dispositivo condiviso si
 * pulisce qui, esplicitamente, quando l'utente lascia l'identita' (logout): e'
 * l'unico momento in cui la chiave di quell'identita' e' ancora disponibile per
 * firmare. Si tiene la subscription del browser perche' la prossima identita' la
 * possa riusare senza ri-chiedere il permesso: syncPushForActiveIdentity la
 * riregistra al login.
 */
export async function deregisterPushFromGateway(loginMethod: LoginMethod): Promise<void> {
  const endpoint = await currentEndpoint()
  if (!endpoint) return
  await Promise.race([
    deleteRegistration(endpoint, loginMethod),
    new Promise<void>((r) => setTimeout(r, DEREGISTER_TIMEOUT_MS)),
  ])
}

/**
 * Riallinea la registrazione push all'identità attiva. No-op se il push non è mai
 * stato attivato su questo browser: cambiare identità non deve chiedere permessi
 * che l'utente non aveva concesso.
 *
 * Senza questo, la sottoscrizione restava legata alla PRIMA identità: le altre non
 * ricevevano nulla, e arrivavano invece notifiche generiche della prima mentre se ne
 * usava un'altra, impossibile capire per chi fossero.
 */
export async function syncPushForActiveIdentity(
  loginMethod: LoginMethod,
  exclusive: boolean,
): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return
  const reg = await navigator.serviceWorker.ready
  if (!(await reg.pushManager.getSubscription())) return
  try {
    const ok = await subscribeToPush(loginMethod, exclusive)
    if (!ok) {
      // Non e' innocuo: il gateway resta legato all'identita' PRECEDENTE, quindi
      // continuano ad arrivare le sue notifiche mentre se ne usa un'altra, e il
      // toggle in Impostazioni mostra "attivo", perche' guarda la subscription del
      // browser e non chi sia registrato sul server. Va detto, non ingoiato.
      console.warn('[push] riallineamento all\'identita\' attiva non riuscito: le notifiche potrebbero restare quelle dell\'identita\' precedente')
    }
  } catch (e) {
    console.warn('[push] riallineamento all\'identita\' attiva fallito:', e)
  }
}

/** I relay esplicitamente selezionati, senza discovery aggiuntiva lato gateway. */
export function selectedPushRelays(): string[] {
  const settings = useSettingsStore.getState()
  const owner = useAuthStore.getState().publicKey.toLowerCase()
  let inbox: URL | null = null
  try { if (settings.inboxHost) inbox = new URL(settings.inboxHost) } catch { /* host non configurato */ }
  const belongsToCurrentIdentity = (relay: string): boolean => {
    if (!inbox) return true
    try {
      const url = new URL(relay)
      const basePath = inbox.pathname.replace(/\/+$/, '')
      const path = url.pathname.replace(/\/+$/, '')
      if (url.origin !== inbox.origin || !path.startsWith(basePath + '/')) return true
      const inboxOwner = path.slice(basePath.length + 1)
      // dmRelayExtras e relays sono globali. Prima che reconcileInboxMembership
      // giri, possono ancora contenere l'inbox dell'identità appena lasciata.
      return !/^[0-9a-f]{64}$/i.test(inboxOwner) || inboxOwner.toLowerCase() === owner
    } catch { return true }
  }
  return [...new Set([...useRelayStore.getState().relays, ...settings.dmRelayExtras])]
    .filter(belongsToCurrentIdentity).slice(0, 8)
}

/** Aggiorna lo snapshot quando l'utente cambia relay; il poll non deve conservare
 * un relay rimosso fino al prossimo login. Invii serializzati e senza nuovi prompt
 * di permesso notifiche: si esegue solo se la subscription esiste già. */
export function watchPushRelaySnapshot(pubkey: string, loginMethod: LoginMethod, exclusive: boolean): () => void {
  let stopped = false
  let selected = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending = Promise.resolve()
  const changed = () => {
    const next = JSON.stringify(selectedPushRelays())
    if (next === selected || stopped) return
    selected = next
    clearTimeout(timer)
    timer = setTimeout(() => {
      pending = pending.then(async () => {
        if (!stopped && useAuthStore.getState().publicKey === pubkey) {
          await syncPushForActiveIdentity(loginMethod, exclusive)
        }
      }).catch(() => {})
    }, 300)
  }
  const stopRelays = useRelayStore.subscribe(changed)
  const stopSettings = useSettingsStore.subscribe(changed)
  changed() // anche reload/sblocco di una registrazione precedente allo snapshot
  return () => { stopped = true; clearTimeout(timer); stopRelays(); stopSettings() }
}
