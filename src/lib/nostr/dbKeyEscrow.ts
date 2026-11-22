// Escrow della DB-key at-rest sui relay (Stadio 1 robustezza chiavi). Per i login
// remoti (NIP-07/46) la DB-key è casuale e vive cifrata-verso-sé in localStorage:
// se il browser viene ripulito o si cambia dispositivo, va persa. Qui la
// custodiamo ANCHE su un evento NIP-78 (kind:30078) col MEDESIMO ciphertext
// NIP-44 (opaco per chiunque, decifrabile solo dal signer). Così è ripristinabile
// da qualsiasi dispositivo con lo stesso signer. Additivo: non cambia la chiave.
//
// Privacy: l'evento è pubblico ma il contenuto è ciphertext; il d-tag rivela solo
// che questo pubkey usa la cifratura at-rest di Flectos (metadato minore, come i
// puntatori già pubblici). Nessuna riduzione di sicurezza (NIP-44 verso sé stessi).

import { SimplePool } from 'nostr-tools'
import { useRelayStore } from '../../store/relayStore'
import type { NostrSigner } from './remoteSigner'
import { signEventAny } from './nip51Mute'
import type { LoginMethod } from '../../store/authStore'

const KIND = 30078
const D_TAG = 'flectos/dbkey'

// EOSE entro questo tempo. Breve di proposito (FL-09): gli eventi stored
// arrivano subito, e oltre il secondo e mezzo l'attesa si sente sullo sblocco
// senza aggiungere certezza. Alla scadenza si usa il meglio visto e lo si
// segnala, mai si blocca l'utente.
export const EOSE_TIMEOUT_MS = 1500

/** Un evento escrow per come lo vediamo sul filo: bastano content e created_at. */
export interface EscrowEvent {
  content: string
  created_at: number
}

/**
 * Esito della scelta. `timedOut` dice che l'EOSE non e' arrivato: il chiamante
 * lo segnala (console.warn) ma prosegue, perche' un relay lento non deve
 * impedire l'uso di una chiave che abbiamo comunque visto.
 */
export type EscrowPick =
  | { status: 'found'; ct: string; createdAt: number; timedOut: boolean }
  | { status: 'absent' }
  | { status: 'unreachable' }
  | { status: 'stale'; createdAt: number }

/**
 * Scelta PURA dell'escrow da adottare (FL-09). Vince il created_at MASSIMO, non
 * il primo che risponde: un relay ostile (o solo disallineato) non deve decidere
 * la chiave al posto nostro, altrimenti la rotazione di una chiave compromessa
 * viene annullata (kind:30078 e' replaceable, quindi il created_at maggiore e'
 * quello che i client onesti considerano corrente).
 *
 * `floorCreatedAt` e' il created_at dell'escrow gia' in uso (o appena pubblicato)
 * in questa sessione: un evento piu' vecchio e' `stale` e va rifiutato. Il
 * confronto e' stretto, cosi' lo stesso evento riletto (stesso created_at) resta
 * adottabile.
 *
 * `timeoutReached` distingue l'assenza PROVATA (EOSE e nessun evento) dal non
 * sapere (nessuna EOSE): solo il primo e' `absent`, e su quello si puo' generare
 * una chiave nuova (invariante #13).
 */
export function pickNewestEscrow(
  events: readonly EscrowEvent[],
  timeoutReached: boolean,
  floorCreatedAt: number | null = null,
): EscrowPick {
  let best: EscrowEvent | null = null
  for (const ev of events) {
    if (!ev || typeof ev.content !== 'string' || ev.content.length === 0) continue
    if (!Number.isFinite(ev.created_at)) continue
    if (best === null || ev.created_at > best.created_at) best = ev
  }
  if (best === null) return timeoutReached ? { status: 'unreachable' } : { status: 'absent' }
  if (floorCreatedAt !== null && best.created_at < floorCreatedAt) {
    return { status: 'stale', createdAt: best.created_at }
  }
  return { status: 'found', ct: best.content, createdAt: best.created_at, timedOut: timeoutReached }
}

// Ultimo escrow adottato o pubblicato in QUESTA sessione, per pubkey. E' la
// memoria che rende effettivo il rifiuto dell'escrow piu' vecchio: il created_at
// del valore in uso esiste solo qui (driveDbKey cachea la CryptoKey, remoteDbKey
// il solo ciphertext, nessuno dei due il timestamp), quindi il pavimento
// anti-rollback vive accanto a chi adotta l'escrow. Vale per la sessione: dopo un
// reload l'ordine lo decide il created_at massimo fra tutti i relay interpellati.
const _ultimoEscrow = new Map<string, { ct: string; createdAt: number }>()

/** Registra (o alza) il pavimento anti-rollback per la pubkey. */
function ricordaEscrow(pubkey: string, ct: string, createdAt: number): void {
  const prev = _ultimoEscrow.get(pubkey)
  if (!prev || createdAt >= prev.createdAt) _ultimoEscrow.set(pubkey, { ct, createdAt })
}

/** Created_at dell'escrow in uso, o null se non ne abbiamo ancora adottato uno. */
function pavimentoEscrow(pubkey: string): number | null {
  return _ultimoEscrow.get(pubkey)?.createdAt ?? null
}

/**
 * Ciphertext della DB-key escrowed sui relay, o null se assente/non raggiungibile.
 *
 * Delega a `fetchDbKeyEscrowStatus` (FL-09): la vecchia `pool.get` adottava il
 * PRIMO evento ricevuto, quindi il relay piu' veloce sceglieva la chiave. Cosi'
 * anche i chiamanti di questo helper (ensureDbKeyEscrow, recovery) passano dalla
 * scelta per created_at massimo e dal pavimento anti-rollback.
 */
export async function fetchDbKeyEscrow(pubkey: string): Promise<string | null> {
  const r = await fetchDbKeyEscrowStatus(pubkey)
  return r.status === 'found' ? r.ct : null
}

// Esito tri-stato dell'escrow. Serve a #13: decidere se è SICURO generare una
// DB-key nuova. `fetchDbKeyEscrow` sopra collassa "vuoto" e "irraggiungibile" in
// null, indistinguibili, e generare su "irraggiungibile" sovrascrive una chiave
// che esiste ma non vediamo (perdita dati permanente).
export type DbKeyEscrowResult =
  | { status: 'found'; ct: string } // relay raggiunto, evento presente
  | { status: 'absent' }            // relay raggiunti + EOSE, nessun evento: assenza POSITIVA
  | { status: 'unreachable' }       // niente relay, o nessuna EOSE entro il timeout: ignoto

// Distingue assenza-provata da irraggiungibilità. Generare una chiave nuova è
// lecito SOLO su 'absent'. La `oneose` di subscribeMany è aggregata (fira quando
// TUTTI i relay hanno EOSE'd, abstract-pool.js); gli eventi stored precedono
// l'EOSE per-relay, quindi l'EOSE aggregato arriva dopo averli visti tutti. Un
// relay che non connette non conta nell'EOSE, quindi niente oneose.
//
// FL-09: NON si adotta più il primo evento. Si accumula fino all'EOSE (o al
// timeout breve) e si sceglie col created_at massimo (`pickNewestEscrow`); il
// timeout con almeno un evento lo usa e lo segnala, il timeout senza eventi resta
// 'unreachable'. Vedere il commento su `pickNewestEscrow` per il perché.
export async function fetchDbKeyEscrowStatus(
  pubkey: string,
  timeoutMs = EOSE_TIMEOUT_MS,
): Promise<DbKeyEscrowResult> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return { status: 'unreachable' }
  const pool = new SimplePool()
  return await new Promise<DbKeyEscrowResult>((resolve) => {
    let settled = false
    const events: EscrowEvent[] = []
    const finish = (r: DbKeyEscrowResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { sub.close() } catch { /* già chiusa */ }
      pool.close(relays)
      resolve(r)
    }
    // Sceglie fra quanto raccolto e traduce la scelta pura in un esito.
    const concludi = (timeoutReached: boolean) => {
      const pick = pickNewestEscrow(events, timeoutReached, pavimentoEscrow(pubkey))
      if (pick.status === 'found') {
        if (pick.timedOut) {
          // Timeout prima dell'EOSE: si usa il meglio visto (non si blocca
          // l'utente) ma il caso resta osservabile nei log.
          console.warn(
            `[dbKeyEscrow] EOSE non arrivato in ${timeoutMs}ms: uso l'escrow piu' recente visto (created_at ${pick.createdAt})`,
          )
        }
        ricordaEscrow(pubkey, pick.ct, pick.createdAt)
        return finish({ status: 'found', ct: pick.ct })
      }
      if (pick.status === 'stale') {
        // Il meglio che i relay offrono e' piu' VECCHIO di quello gia' in uso:
        // adottarlo riporterebbe in servizio una chiave ruotata. Si continua a
        // usare quella in uso, che conosciamo perche' l'abbiamo adottata o
        // pubblicata in questa sessione.
        const inUso = _ultimoEscrow.get(pubkey)
        return finish(inUso ? { status: 'found', ct: inUso.ct } : { status: 'unreachable' })
      }
      return finish(pick)
    }
    const timer = setTimeout(() => concludi(true), timeoutMs)
    const sub = pool.subscribeMany(
      relays,
      { kinds: [KIND], authors: [pubkey], '#d': [D_TAG], limit: 1 },
      {
        // `limit: 1` per relay: ogni relay manda il suo evento piu' recente per
        // questo d-tag replaceable, e il massimo lo sceglie pickNewestEscrow.
        onevent: (ev) => { events.push({ content: ev.content, created_at: ev.created_at }) },
        oneose: () => concludi(false),
      }
    )
  })
}

/** Pubblica l'escrow (ciphertext già pronto) come evento NIP-78. Best-effort. */
export async function publishDbKeyEscrow(signer: NostrSigner, ciphertext: string): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return
  const signed = await signer.signEvent({
    kind: KIND,
    content: ciphertext,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['d', D_TAG]],
  })
  // Alza il pavimento anti-rollback (FL-09): da qui in avanti un escrow con
  // created_at minore, per quanto un relay lo serva, non va piu' adottato.
  ricordaEscrow(signed.pubkey, ciphertext, signed.created_at)
  const pool = new SimplePool()
  try {
    await Promise.allSettled(pool.publish(relays, signed))
  } finally {
    pool.close(relays)
  }
}

/** Come publishDbKeyEscrow, ma instradata per metodo di login (worker locale oltre
 *  a NIP-07/46). Serve alla convergenza del Drive: anche i login locali (nsec/passkey)
 *  devono poter pubblicare l'escrow (seed della DB-key canonica). Best-effort. */
export async function publishDbKeyEscrowAny(loginMethod: LoginMethod, ciphertext: string): Promise<void> {
  const relays = useRelayStore.getState().relays
  if (relays.length === 0) return
  const signed = await signEventAny(
    { kind: KIND, content: ciphertext, created_at: Math.floor(Date.now() / 1000), tags: [['d', D_TAG]] },
    loginMethod,
  )
  // Pavimento anti-rollback anche sul percorso di convergenza (FL-09).
  ricordaEscrow(signed.pubkey, ciphertext, signed.created_at)
  const pool = new SimplePool()
  try {
    await Promise.allSettled(pool.publish(relays, signed))
  } finally {
    pool.close(relays)
  }
}

/** Pubblica l'escrow solo se non è già presente sui relay (migrazione idempotente). */
export async function ensureDbKeyEscrow(pubkey: string, signer: NostrSigner, ciphertext: string): Promise<void> {
  try {
    if (await fetchDbKeyEscrow(pubkey)) return
    await publishDbKeyEscrow(signer, ciphertext)
  } catch {
    /* best-effort: se i relay non rispondono, resta il solo localStorage */
  }
}
