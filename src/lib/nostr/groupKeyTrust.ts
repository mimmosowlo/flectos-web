// Valutazione di fiducia per i payload `group_key` (gruppi Tipo B) ricevuti via
// DM NIP-17. Un group_key è un JSON { type:'group_key', groupId, keyHex,
// keyVersion } dentro un gift wrap kind:1059, inviabile da CHIUNQUE a chiunque,
// e i groupId NON sono segreti (tag ["g"] pubblico su kind:1060/39100/39101).
//
// Prima di questo modulo il ricevente persisteva la chiave senza alcuna
// autenticazione del mittente: un estraneo poteva iniettare una keyVersion
// altissima con una chiave propria (da quel momento la vittima cifrava i messaggi
// in uscita con la chiave dell'attaccante, che leggeva tutto) oppure sovrascrivere
// una versione esistente (storico cifrato con quella versione illeggibile).
// La decisione di fiducia passa ora SOLO da evaluateIncomingGroupKey.

export interface IncomingGroupKeyPayload {
  groupId: string
  keyHex: string
  keyVersion: number
}

// Stato locale rilevante, raccolto dal chiamante (Dexie + identità corrente)
// così la funzione resta pura e testabile.
export interface GroupKeyLocalState {
  groupExists: boolean        // il gruppo è già nel DB locale
  groupType: 'small' | 'large' | undefined
  groupConfirmed: boolean
  senderIsAdmin: boolean      // senderPubkey è admin nella member list locale
  knownKeyVersions: number[]  // versioni di chiave già persistite per il gruppo
  myPubkey?: string           // nostra pubkey (per riconoscere le self-copy)
}

export type GroupKeyRejectReason =
  | 'malformed-key'      // keyHex non 64 hex lowercase, o keyVersion non intero >= 1
  | 'group-unconfirmed'
  | 'wrong-group-type'
  | 'not-admin'          // mittente non admin nella member list locale
  | 'duplicate-version'  // versione già presente: MAI sovrascrivere (neppure da admin)
  | 'downgrade'          // versione <= massima nota: replay, non una rotazione

export type GroupKeyVerdict =
  | { outcome: 'accept' }
  | { outcome: 'reject'; reason: GroupKeyRejectReason }
  | { outcome: 'pending-invite' }  // gruppo sconosciuto: serve consenso esplicito in UI

const GROUP_KEY_HEX_RE = /^[0-9a-f]{64}$/

export function evaluateIncomingGroupKey(
  payload: IncomingGroupKeyPayload,
  senderPubkey: string,
  localState: GroupKeyLocalState
): GroupKeyVerdict {
  // Validazione formale PRIMA di qualsiasi logica di trust: resta input esterno
  // anche se arriva da un DM decifrato.
  if (
    !GROUP_KEY_HEX_RE.test(payload.keyHex) ||
    !Number.isInteger(payload.keyVersion) ||
    payload.keyVersion < 1
  ) {
    return { outcome: 'reject', reason: 'malformed-key' }
  }

  // Gruppo sconosciuto in locale: niente creazione silenziosa con mittente=admin.
  // Unica eccezione la self-copy (senderPubkey === nostra pubkey): il seal NIP-17
  // è firmato dalla nostra stessa chiave, quindi il payload l'ha emesso un nostro
  // altro dispositivo (creazione gruppo / addMember fatti altrove), fiducia
  // equivalente a noi stessi, come già per le self-copy dei messaggi.
  if (!localState.groupExists) {
    return senderPubkey === localState.myPubkey ? { outcome: 'accept' } : { outcome: 'pending-invite' }
  }

  // Il bootstrap Tipo A non autorizza il percorso delle chiavi Tipo B.
  if (!localState.groupConfirmed) return { outcome: 'reject', reason: 'group-unconfirmed' }
  if (localState.groupType !== 'large') return { outcome: 'reject', reason: 'wrong-group-type' }

  // Gruppo noto: solo un admin della member list LOCALE può distribuire chiavi
  // (stesso principio anti-spoofing già usato per kind:39101 e group_invite).
  if (!localState.senderIsAdmin) return { outcome: 'reject', reason: 'not-admin' }

  // Mai sovrascrivere una versione esistente, neppure se arriva da un admin:
  // una rotazione legittima ha sempre versione NUOVA; sovrascrivere renderebbe
  // illeggibile lo storico cifrato con la versione rimpiazzata.
  if (localState.knownKeyVersions.includes(payload.keyVersion)) {
    return { outcome: 'reject', reason: 'duplicate-version' }
  }

  // Catch-up consentito solo in avanti: la versione deve superare il massimo noto
  // (chi si è perso una rotazione recupera, ma un replay di chiavi vecchie dai
  // relay non può regredire la chiave corrente né riempire versioni intermedie
  // sotto il massimo, una rotazione distribuisce sempre l'ultima versione).
  const maxKnown = Math.max(0, ...localState.knownKeyVersions)
  if (payload.keyVersion <= maxKnown) return { outcome: 'reject', reason: 'downgrade' }

  return { outcome: 'accept' }
}
