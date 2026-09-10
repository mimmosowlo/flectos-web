import { rilevaCambioIdentita } from './profileChange'
import { useIdentityChangeStore } from '../../store/identityChangeStore'
import { useProfileStore } from '../../store/profileStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useAuthStore } from '../../store/authStore'
import { verifyNip05 } from './nip05'
import type { NostrClient } from './client'

// Dedup in-flight: ConversationList re-esegue l'effect ad ogni messaggio
// in arrivo (cambio di `conversations`), generando N fetch concorrenti per
// lo stesso pubkey. Nei log si vedevano 8-10 [profile] fetch start per
// pubkey. Una sola promise per pubkey è sufficiente: tutte le chiamate
// concorrenti aspettano lo stesso risultato.
const inFlight = new Map<string, Promise<void>>()

// Retry ritardato dopo un timeout persistente: se i relay sono temporaneamente
// lenti/giù (purplepag.es TLS-hang sul 2026-08-27, damus 503 sporadici), il
// TTL "failed" di 15s aspetta un trigger esterno (nuovo messaggio, cambio
// tab) per riprovare. Se l'utente è fermo sulla chat senza messaggi in
// arrivo, la cache resta su npub a oltranza. Scheduliamo qui un terzo
// tentativo a 10-20s: copre l'outage breve, si auto-ritira se nel frattempo
// un altro path (effetto rilanciato) ha già riprovato con successo.
// Limite: una sola schedulazione per pubkey (Map.has). Se il retry ritardato
// fallisce ancora, NON ne schedula un altro: il prossimo trigger (isStale →
// effetto rilanciato) gestisce. Evita una pioggia di timer se un relay è
// cronicamente giù.
const backgroundRetries = new Map<string, ReturnType<typeof setTimeout>>()
const BG_RETRY_MIN_MS = 10_000
const BG_RETRY_JITTER_MS = 10_000

function scheduleBackgroundRetry(
  client: NostrClient,
  pubkey: string,
  signal?: { cancelled: boolean }
): void {
  if (backgroundRetries.has(pubkey)) return
  if (signal?.cancelled) return
  const delay = BG_RETRY_MIN_MS + Math.random() * BG_RETRY_JITTER_MS
  const timer = setTimeout(() => {
    backgroundRetries.delete(pubkey)
    if (signal?.cancelled) return
    // Rientra nello stesso dedup di fetchAndStoreProfile. Il flag
    // `skipBackgroundRetry` impedisce la RI-schedulazione se anche questo
    // fetch va in timeout: altrimenti un relay cronicamente giù produrrebbe
    // una pioggia di timer (uno per ogni retry che fallisce). Lasciamo che
    // il prossimo trigger esterno (nuovo messaggio, cambio tab, riapertura
    // chat) gestisca un secondo BG retry.
    fetchAndStoreProfile(client, pubkey, signal, { skipBackgroundRetry: true })
      .catch(() => { /* retry fallito: tollerante */ })
  }, delay)
  backgroundRetries.set(pubkey, timer)
}

// Cancella i retry pendenti — chiamato al logout/switch identità per non
// aggiornare lo store con un profilo "di un altro" dopo che l'utente è uscito.
export function cancelBackgroundProfileRetries(): void {
  for (const t of backgroundRetries.values()) clearTimeout(t)
  backgroundRetries.clear()
}

// #7: la verifica NIP-05 in `doFetch` parte solo se showExternalAvatars era ON al
// momento del fetch. I profili già in cache (presi con l'opzione OFF) restano con
// nip05Verified=undefined e non ri-verificano al toggle (niente re-fetch). Qui
// facciamo il backfill: verifica i profili con nip05 non ancora tentati. Da
// chiamare quando l'opzione passa a ON (e all'avvio se è già ON).
export function verifyPendingNip05(): void {
  if (!useSettingsStore.getState().showExternalAvatars) return
  for (const p of Object.values(useProfileStore.getState().profiles)) {
    if (p.nip05 && p.nip05Verified === undefined) {
      verifyNip05(p.nip05, p.pubkey).then((ok) => {
        // null = non verificabile ora: si lascia `undefined`, così il backfill
        // riproverà, invece di incidere una spunta negativa dovuta alla rete.
        if (ok === null) return
        const current = useProfileStore.getState().getProfile(p.pubkey)
        if (current) useProfileStore.getState().setProfile({ ...current, nip05Verified: ok })
      })
    }
  }
}

/**
 * Fetcha kind:0 per `pubkey` da tutti i relay e popola il `profileStore`.
 * Avvia in background la verifica NIP-05 se il profilo dichiara un nip05.
 *
 * Usato da `useProfile` (apertura chat / header) e da `ConversationList`
 * (refresh dei contatti in elenco). Tenere la logica in un punto solo evita
 * che le due strade divergano (es. solo una applica la verifica nip05, solo
 * una valida l'HTTPS sulla picture).
 */
export async function fetchAndStoreProfile(
  client: NostrClient,
  pubkey: string,
  signal?: { cancelled: boolean },
  options?: { skipBackgroundRetry?: boolean }
): Promise<void> {
  const pending = inFlight.get(pubkey)
  if (pending) return pending
  const task = doFetch(client, pubkey, signal, options?.skipBackgroundRetry).finally(() => {
    inFlight.delete(pubkey)
  })
  inFlight.set(pubkey, task)
  return task
}

async function doFetch(
  client: NostrClient,
  pubkey: string,
  signal?: { cancelled: boolean },
  skipBackgroundRetry?: boolean
): Promise<void> {
  let result = await client.fetchProfile(pubkey)
  if (signal?.cancelled) return

  // Timeout (relay lenti, transitorio): un retry una-tantum dopo un breve
  // backoff con jitter (per non sincronizzare i retry di molti contatti),
  // prima di rinunciare. Elimina il "buco" in cui il profilo restava vuoto
  // finché qualcosa non ri-renderizzava.
  if (result === 'timeout') {
    await new Promise(r => setTimeout(r, 1000 + Math.random() * 1500))
    if (signal?.cancelled) return
    result = await client.fetchProfile(pubkey)
    if (signal?.cancelled) return
  }

  const now = Math.floor(Date.now() / 1000)
  const store = useProfileStore.getState()

  if (result === 'timeout') {
    // Ancora nessuna risposta dopo il retry: cache "failed" con TTL corto →
    // verrà ritentato presto (vedi PROFILE_TTL_FAILED_SECONDS). In più
    // scheduliamo un retry ritardato per coprire l'outage breve quando
    // l'utente è fermo sulla chat (vedi scheduleBackgroundRetry sopra). Il
    // flag skipBackgroundRetry evita la pioggia di timer quando il BG retry
    // stesso fallisce.
    store.setProfile({ pubkey, fetchedAt: now, fetchFailed: true })
    if (!skipBackgroundRetry) scheduleBackgroundRetry(client, pubkey, signal)
    return
  }

  if (result === 'no-profile') {
    // I relay hanno risposto: il pubkey non ha un kind:0. TTL normale per non
    // martellarli. (fetchFailed assente → TTL "null" standard.)
    store.setProfile({ pubkey, fetchedAt: now })
    return
  }

  applyProfileEvent(result, pubkey, now, signal)
}

// Estrae i metadati dal kind:0 e popola lo store; avvia la verifica NIP-05 in
// background. Condiviso tra primo tentativo e retry così le due strade non divergono.
function applyProfileEvent(
  event: { content: string; created_at: number },
  pubkey: string,
  now: number,
  signal?: { cancelled: boolean }
): void {
  const store = useProfileStore.getState()
  try {
    const meta = JSON.parse(event.content)
    // Fix SEC-4: accetta solo URL HTTPS per le immagini profilo — previene
    // tracking pixel e l'uso di schemi arbitrari (javascript:, data:, ecc.)
    const pictureUrl = typeof meta.picture === 'string' && /^https:\/\/.+/.test(meta.picture)
      ? meta.picture
      : undefined
    const nip05 = typeof meta.nip05 === 'string' ? meta.nip05 : undefined

    const precedente = store.getProfile(pubkey)

    // Evento PIU' VECCHIO di quello che abbiamo gia': si scarta.
    //
    // `profilePool.get` interroga piu' relay e tiene il created_at maggiore fra
    // CHI HA RISPOSTO in tempo. Un relay lento o assente in un giro e presente
    // nel successivo fa quindi vincere una versione diversa: senza questo
    // controllo il profilo oscillerebbe fra due copie entrambe legittime — e
    // l'avviso di cambio identita' scatterebbe a ogni oscillazione, che e' il
    // modo piu' rapido di insegnare a ignorarlo.
    //
    // Si aggiorna comunque `fetchedAt`, altrimenti il TTL resterebbe scaduto e
    // i relay verrebbero interrogati in continuazione.
    if (precedente?.eventCreatedAt != null && event.created_at < precedente.eventCreatedAt) {
      store.setProfile({ ...precedente, fetchedAt: now })
      return
    }

    // Il profilo che l'utente ha visto finora e' cambiato in qualcosa che
    // somiglia a un'altra persona? Il kind:0 e' un dato che un relay puo'
    // sostituire, e nome/avatar/NIP-05 sono gli unici appigli con cui si
    // riconosce qualcuno qui dentro. Vedi profileChange.ts.
    //
    // Due casi in cui NON si avvisa:
    //  - il proprio profilo. Modificarlo da un altro device e' una cosa che si
    //    e' fatti da soli, e avvisarsene sarebbe solo rumore.
    //  - un profilo in cache da PRIMA che esistesse `eventCreatedAt`: li' non si
    //    puo' sapere se l'evento in arrivo e' piu' nuovo o piu' vecchio, e al
    //    primo avvio dopo l'aggiornamento uscirebbe una raffica di avvisi falsi.
    //    Si registra il created_at e si avvisera' dalla volta dopo.
    const proprio = useAuthStore.getState().publicKey === pubkey
    const confrontabile = precedente?.eventCreatedAt != null
    if (!proprio && confrontabile) {
      const cambi = rilevaCambioIdentita(precedente, {
        display_name: typeof meta.display_name === 'string' ? meta.display_name : undefined,
        name: typeof meta.name === 'string' ? meta.name : undefined,
        picture: pictureUrl,
        nip05,
      })
      if (cambi.length > 0) useIdentityChangeStore.getState().segnala(pubkey, cambi, now)
    }

    store.setProfile({
      pubkey,
      name: typeof meta.name === 'string' ? meta.name : undefined,
      display_name: typeof meta.display_name === 'string' ? meta.display_name : undefined,
      picture: pictureUrl,
      about: typeof meta.about === 'string' ? meta.about : undefined,
      nip05,
      nip05Verified: undefined,
      fetchedAt: now,
      eventCreatedAt: event.created_at
    })

    // #7: la verifica NIP-05 fa un fetch a un dominio di terzi scelto dal
    // profilo → IP leak ZERO-CLICK solo aprendo una chat. La avviamo in automatico
    // SOLO se l'utente ha già scelto di contattare host esterni (stesso gate
    // privacy di showExternalAvatars, default OFF). Altrimenti la verifica resta
    // su azione esplicita (es. apertura del profilo).
    if (nip05 && useSettingsStore.getState().showExternalAvatars) {
      // Verifica in background: la spunta apparirà quando il fetch a
      // .well-known/nostr.json risponde. Mai bloccare il render del profilo.
      verifyNip05(nip05, pubkey).then((ok) => {
        if (signal?.cancelled) return
        // null = non verificabile ORA: si lascia lo stato com'era invece di
        // scrivere una spunta negativa, che essendo persistita farebbe apparire
        // non verificato un contatto legittimo fino al refresh successivo.
        if (ok === null) return
        const current = useProfileStore.getState().getProfile(pubkey)
        if (!current) return
        useProfileStore.getState().setProfile({ ...current, nip05Verified: ok })
      })
    }
  } catch {
    store.setProfile({ pubkey, fetchedAt: now })
  }
}
