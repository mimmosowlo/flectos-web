// Storico delle chiamate: righe locali in IndexedDB, mostrate in linea nella chat
// ("Chiamata persa", "In uscita · 00:42").
//
// LOCALE E BASTA, di proposito. NIP-AC non definisce alcun evento per lo storico —
// niente kind per persa/rifiutata/durata (verificato sulla spec, non dedotto) —
// quindi qualunque sincronizzazione cross-device richiederebbe di inventarsi un
// formato che poi la spec potrebbe definire diversamente. Si aspetta.
//
// Fuori anche dal backup: il formato canonico v2 è condiviso e verificato
// interoperabile con Android, che le chiamate non ce l'ha ancora. Le tabelle nel
// backup sono elencate a mano (dumpCanonicalTables / dumpAllTables), quindi
// `calls` non ci finisce da sola. Quando le chiamate esisteranno su entrambe le
// piattaforme si aggiungerà come tabella canonica opzionale, su web e Android
// insieme e con i test.
//
// Nessuna cifratura per-campo: qui non c'è contenuto, solo metadati (con chi,
// quando, quanto). Sono gli stessi dati che la tabella `messages` tiene già in
// chiaro nei suoi indici (conversationId, senderPubkey), e l'intero IndexedDB è
// comunque cifrato at-rest dalla DB-key.

// Le operazioni sul DB stanno in db/database.ts (saveCallRecord, getCallsByConversation,
// deleteCallsByConversation), non qui: `db` è privato di quel modulo e viene
// RIASSEGNATO al cambio identità. Un modulo che ne tenesse un riferimento
// scriverebbe nel database dell'identità precedente — è la stessa comingling che
// il partizionamento per pubkey esiste per impedire.
import type { CallDirection, CallEndInfo, CallEndReason } from './callSession'
import type { CallType } from './nipAC'

export type CallOutcome = 'answered' | 'missed' | 'declined' | 'cancelled' | 'failed'

export interface CallRecord {
  callId: string
  /** Pubkey del contatto: stessa convenzione di DecryptedMessage.conversationId per i DM. */
  conversationId: string
  peerPubkey: string
  direction: CallDirection
  outcome: CallOutcome
  media: CallType
  /** Epoch secondi dell'inizio (squillo), non della connessione. */
  startedAt: number
  durationSec: number
  /** Il media è passato dal TURN (o è stato forzato a passarci). */
  relayUsed: boolean
  /**
   * Il nostro indirizzo era già stato consegnato al peer.
   *
   * Opzionale perché i record salvati prima che esistesse non ce l'hanno: lì
   * vale `undefined`, che significa "non si sa" — e in quel caso la UI non deve
   * affermare nulla, in nessuna delle due direzioni.
   */
  addressExposed?: boolean
}

/**
 * Traduce l'esito tecnico della sessione in quello che l'utente legge in chat.
 * Puro ed esportato per i test.
 */
export function outcomeFor(direction: CallDirection, reason: CallEndReason, answered: boolean): CallOutcome {
  if (answered) return 'answered'
  switch (reason) {
    case 'failed':
      return 'failed'
    case 'rejected-local':
    case 'rejected-remote':
      return 'declined'
    case 'hangup-local':
      // Non risposta e chiusa da noi: in uscita l'abbiamo annullata noi; in
      // entrata significa che abbiamo scartato lo squillo senza mandare il 25054.
      return direction === 'out' ? 'cancelled' : 'declined'
    case 'hangup-remote':
      // L'altro ha chiuso mentre squillava: per chi riceveva è una persa, per chi
      // chiamava è l'altro che ha annullato.
      return direction === 'in' ? 'missed' : 'cancelled'
    case 'timeout':
    case 'glare-lost':
    default:
      return 'missed'
  }
}

export function buildCallRecord(params: {
  callId: string
  peerPubkey: string
  direction: CallDirection
  media: CallType
  startedAt: number
  end: CallEndInfo
}): CallRecord {
  return {
    callId: params.callId,
    conversationId: params.peerPubkey,
    peerPubkey: params.peerPubkey,
    direction: params.direction,
    outcome: outcomeFor(params.direction, params.end.reason, params.end.answered),
    media: params.media,
    startedAt: params.startedAt,
    durationSec: params.end.durationSec,
    relayUsed: params.end.relayUsed,
    addressExposed: params.end.addressExposed,
  }
}

