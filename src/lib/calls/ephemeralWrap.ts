// Gift wrap EPHEMERAL kind:21059 per il signaling delle chiamate (NIP-AC).
//
// Differenze rispetto a lib/nostr/nip17.ts — sono tre, e sono il motivo per cui
// questo file esiste invece di riusare createSingleGiftWrap*:
//
// 1. NESSUN seal kind:13. NIP-AC dice: firma l'evento di signaling con la chiave
//    del mittente, poi wrappalo in un 21059 cifrato NIP-44 con chiave effimera.
//    Un solo strato di cifratura. L'identità del mittente sta nella firma
//    dell'evento interno, non in un seal.
// 2. kind del wrap 21059 (ephemeral), non 1059. I relay NON lo conservano: o
//    arriva a una subscription viva, o è perso. Voluto.
// 3. created_at = ADESSO, non randomizzato all'indietro. Vedi il blocco qui sotto.
//
// Effetto collaterale positivo del punto 1: con login NIP-46 serve UNA sola
// operazione col bunker per evento (la firma), non due. Con il seal ne servirebbero
// due, e durante la raccolta ICE — decine di eventi in pochi secondi — la differenza
// fra uno e due round-trip verso il bunker è la differenza fra una chiamata che si
// aggancia e una che va in timeout.

import { finalizeEvent, generateSecretKey, verifyEvent } from 'nostr-tools'
import type { Event, EventTemplate } from 'nostr-tools'
import { getConversationKey, encrypt } from 'nostr-tools/nip44'
import { getCryptoWorker } from '../crypto/workerClient'
import {
  getSigner,
  isRemoteLogin,
  getFreshNip46Signer,
  type NostrSigner,
} from '../nostr/remoteSigner'
import type { LoginMethod } from '../../store/authStore'
import { isCallSignalKind } from './nipAC'

export const EPHEMERAL_WRAP_KIND = 21059

// Finestra di validità dell'evento INTERNO. Un offer di dieci minuti fa non deve
// far squillare niente: gli ephemeral non si recuperano, quindi un evento vecchio
// o è un replay o è un orologio sballato. 60s copre lo skew normale fra device.
export const SIGNAL_MAX_AGE_SEC = 60

// Finestra di tolleranza sul created_at del WRAP, in lettura. Vedi la nota sotto.
export const WRAP_BACKDATE_TOLERANCE_SEC = 2 * 24 * 60 * 60

// Cap difensivo: un wrap con dentro un SDP sta sotto i 16 KB. 128 KB è il limite
// oltre il quale non vale nemmeno la pena provare a decifrare.
export const MAX_WRAP_BYTES = 128 * 1024

// ── created_at: perché adesso e non la randomizzazione NIP-59 ────────────────
//
// NIP-59 randomizza il created_at del gift wrap fino a 2 giorni nel passato, per
// non rivelare al relay quando sei online. Qui NON si può fare, e la ragione è la
// consegna: la subscription del ricevente ha un `since`, e ogni relay applica i
// filtri anche agli eventi live. Un wrap datato -37h contro una REQ con
// `since: adesso` viene scartato dal relay — la chiamata non squilla mai.
//
// In più il beneficio privacy qui non c'è: un ephemeral esiste solo mentre sei
// connesso al relay, quindi il relay sa già che sei online — è la condizione
// stessa perché l'evento venga instradato.
//
// Asimmetria voluta, per interop: SCRIVIAMO con created_at = adesso, ma
// LEGGIAMO tollerando i backdate (la subscription deve usare
// `since: adesso - WRAP_BACKDATE_TOLERANCE_SEC`), perché un altro client che
// applica NIP-59 alla lettera ci manderebbe wrap datati all'indietro. La validità
// temporale vera si controlla sull'evento INTERNO, che non è randomizzato.

function nowSec(): number {
  return Math.floor(Date.now() / 1000)
}

// ── Serializzazione delle operazioni col signer remoto ───────────────────────
//
// Stessa ragione documentata in nip17.ts per createGiftWrapsNip46: più richieste
// concorrenti verso un bunker NIP-46 possono tornare fuori ordine o perdersi se
// nel frattempo la subscription viene chiusa. Durante una chiamata gli eventi
// partono a raffica (un 25052 per ogni candidate ICE), quindi la coda non è una
// precauzione teorica: senza, il bunker va in confusione al primo ICE gathering.
// Coda unica per tutta l'app: le operazioni col signer sono comunque seriali dal
// punto di vista dell'utente (un solo popup NIP-07 alla volta).
let signerQueue: Promise<unknown> = Promise.resolve()

function enqueueSignerOp<T>(op: () => Promise<T>): Promise<T> {
  const next = signerQueue.then(op, op)
  // La coda non deve morire su un errore della singola operazione.
  signerQueue = next.catch(() => undefined)
  return next
}

async function signInner(template: EventTemplate, loginMethod: LoginMethod): Promise<Event> {
  if (!isRemoteLogin(loginMethod)) {
    return getCryptoWorker().signEvent(template)
  }
  return enqueueSignerOp(async () => {
    const signer: NostrSigner =
      loginMethod === 'nip46' ? await getFreshNip46Signer() : getSigner(loginMethod)
    return (await signer.signEvent(template)) as Event
  })
}

async function decryptWrap(
  wrap: Event,
  loginMethod: LoginMethod,
): Promise<string> {
  if (!isRemoteLogin(loginMethod)) {
    return getCryptoWorker().nip44Decrypt(wrap.content, wrap.pubkey)
  }
  return enqueueSignerOp(async () => {
    const signer: NostrSigner =
      loginMethod === 'nip46' ? await getFreshNip46Signer() : getSigner(loginMethod)
    return signer.nip44.decrypt(wrap.pubkey, wrap.content)
  })
}

/**
 * Firma l'evento di signaling e lo wrappa in un kind:21059 per `recipientPubkeyHex`.
 *
 * La cifratura del wrap usa una chiave effimera monouso generata QUI: non passa dal
 * signer, quindi con NIP-07/NIP-46 il costo è una sola operazione remota (la firma
 * dell'evento interno).
 */
export async function createEphemeralWrap(
  template: EventTemplate,
  recipientPubkeyHex: string,
  loginMethod: LoginMethod,
): Promise<Event> {
  const inner = await signInner(template, loginMethod)

  const ephemeralKey = generateSecretKey()
  const convKey = getConversationKey(ephemeralKey, recipientPubkeyHex)
  const content = encrypt(JSON.stringify(inner), convKey)

  return finalizeEvent(
    {
      kind: EPHEMERAL_WRAP_KIND,
      content,
      created_at: nowSec(),
      tags: [['p', recipientPubkeyHex]],
    },
    ephemeralKey,
  )
}

/**
 * Decifra un kind:21059 e restituisce l'evento di signaling interno, verificato.
 *
 * Lancia su qualunque anomalia. Il chiamante deve trattare l'eccezione come
 * "ignora questo evento": chiunque conosca la nostra pubkey può spedirci un wrap,
 * e un wrap malformato è la norma, non un guasto da mostrare all'utente.
 */
export async function unwrapEphemeral(
  wrap: Event,
  loginMethod: LoginMethod,
): Promise<Event> {
  if (wrap.kind !== EPHEMERAL_WRAP_KIND) {
    throw new Error(`wrap: kind ${wrap.kind}, atteso ${EPHEMERAL_WRAP_KIND}`)
  }
  if (wrap.content.length > MAX_WRAP_BYTES) {
    throw new Error(`wrap: oltre ${MAX_WRAP_BYTES} byte`)
  }

  const innerJson = await decryptWrap(wrap, loginMethod)

  let inner: Event
  try {
    inner = JSON.parse(innerJson) as Event
  } catch {
    throw new Error('wrap: contenuto decifrato non è JSON')
  }

  if (!isCallSignalKind(inner.kind)) {
    throw new Error(`wrap: evento interno di kind ${inner.kind}, non è signaling`)
  }

  // Verifica COMPLETA: id ricalcolato + firma Schnorr.
  //
  // Qui non basta verificare la sola firma sull'id dichiarato — che è quello che
  // fa nip17.ts sul seal, e lì è corretto perché il contenuto del seal è protetto
  // dall'AEAD NIP-44 con la conversation key del mittente. In NIP-AC non c'è seal:
  // l'evento interno sta in chiaro dentro il wrap, e il wrap lo cifra CHIUNQUE con
  // una chiave effimera. Accettando la firma su un id non ricalcolato, un attaccante
  // potrebbe prendere un evento firmato da Alice, sostituirne content e tag tenendo
  // id e sig originali, e farcelo passare come autentico. Quindi: verifyEvent.
  //
  // NOTA PER LA PARITÀ ANDROID: questo impone che il lato Kotlin serializzi l'evento
  // in forma canonica quando ne calcola l'id. Con Gson serve
  // GsonBuilder().disableHtmlEscaping() — l'escaping di default trasforma '=' in
  // '=', e un SDP contiene un '=' per riga: l'id divergerebbe su OGNI evento
  // di signaling e il web rifiuterebbe tutte le chiamate provenienti da Android.
  if (!verifyEvent(inner)) throw new Error('wrap: evento interno con id o firma non validi')

  const age = nowSec() - inner.created_at
  if (age > SIGNAL_MAX_AGE_SEC) throw new Error(`wrap: evento interno vecchio di ${age}s`)
  if (age < -SIGNAL_MAX_AGE_SEC) throw new Error('wrap: evento interno datato nel futuro')

  return inner
}
