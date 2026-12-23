// Tipi condivisi in tutta l'app
import type { CallRecord } from '../lib/calls/callHistory'

export interface KeyPair {
  privateKey: string  // hex 64 char
  publicKey: string   // hex 64 char
}

export interface AuthState {
  publicKey: string
  privateKey: string | null  // null se login via NIP-07 (chiave nell'estensione)
  loginMethod: 'nsec' | 'generated' | 'nip07'
}

export interface DecryptedMessage {
  id: string
  conversationId: string   // pubkey del contatto (DM) oppure groupId (gruppo)
  senderPubkey: string
  content: string
  mediaUrl?: string
  mediaType?: 'image' | 'audio' | 'video' | 'file'
  // --- Media E2EE (NIP-17 kind:15): presenti solo se il file è cifrato ---
  mediaKey?: string        // AES-GCM key hex (monouso per file), cifrata at-rest
  mediaNonce?: string      // AES-GCM nonce hex, cifrato at-rest
  mediaHash?: string       // SHA-256 hex del ciphertext (tag "x", verifica integrità)
  mediaMime?: string       // MIME del file originale (tag "file-type")
  mediaName?: string       // Nome file sanitizzato (estensione cifrata "file-name")
  mediaSize?: number       // Dimensione del file originale in byte (tag "size")
  createdAt: number        // unix timestamp
  isOwn: boolean
  rumorId?: string         // id del kind:14 rumor, uguale per mittente e destinatario, usato per i tag "e" di reply
  replyToId?: string       // rumorId del messaggio a cui si risponde (corrisponde al tag ["e", ...] NIP-17)
  replyToContent?: string  // anteprima del messaggio citato (max 100 char)
  replyToIsOwn?: boolean   // true se il messaggio citato è del mittente corrente
  groupId?: string         // undefined per DM, valorizzato per messaggi di gruppo
  expiresAt?: number       // NIP-40: unix di scadenza (dal tag "expiration" del gift wrap). Purge client-side dopo questo ts
  sendState?: 'failed'     // solo sui PROPRI messaggi: la pubblicazione su tutti i relay è fallita → mostra "riprova" (outbox). Assente = inviato/ricevuto ok
}

export interface Conversation {
  contactPubkey: string
  lastMessage?: DecryptedMessage
  lastCall?: CallRecord
  unreadCount: number
  unreadMessageCount?: number
  unreadCallCount?: number
  hasOwnMessage?: boolean
  hasOwnCall?: boolean
}

// --- Tipi per i gruppi ---

export type GroupType = 'small' | 'large'
export type GroupAccess = 'closed' | 'open'
export type GroupRole = 'admin' | 'member'

export interface GroupMember {
  pubkey: string
  role: GroupRole
}

export interface Group {
  groupId: string
  name: string
  picture?: string
  groupType: GroupType
  access: GroupAccess
  myRole: GroupRole
  members: GroupMember[]   // caricati separatamente dalla tabella group_members
  keyVersion?: number      // solo Tipo B
  createdAt: number
  lastMessageAt: number
  unreadCount: number
  // L'admin ci ha rimossi dal gruppo (payload group_removed). Lo storico resta
  // leggibile, sono anche messaggi nostri, ma l'invio è bloccato. Senza questo
  // flag il rimosso continuava a scrivere nel vuoto: il messaggio partiva e gli
  // altri lo scartavano in silenzio, senza alcun errore visibile.
  removed?: boolean
  // La member list e' ancora quella minima di bootstrap ({invitante, sé}): il
  // gruppo e' nato da un invito e la lista dichiarata dall'invitante NON e' fidata
  // (fix F3, initialMembersForInvite). Si azzera al primo aggiornamento firmato
  // dall'admin ormai noto. Finche' e' true, un mittente fuori lista va messo in
  // attesa e non rifiutato: non sappiamo ancora chi siano i membri veri.
  membersProvisional?: boolean
  // FL-03 (audit 2026-09-21): gruppo Tipo A nato da un `group_invite` di uno
  // SCONOSCIUTO e non ancora confermato dal titolare. La lista dichiarata resta
  // buona per la CONSEGNA (nessun troncamento: lezione di F3), ma nessun ruolo
  // `admin` scritto nel payload ha autorità finché l'utente non conferma: senza
  // questo flag un solo DM non richiesto bastava a installare come admin
  // l'attaccante e a lasciargli riscrivere il roster a piacere. Si azzera alla
  // conferma esplicita (o subito, se l'invitante è già un contatto salvato).
  unconfirmed?: boolean
  /** Latest candidate from an initial admin; never authoritative before consent. */
  pendingRoster?: {
    senderPubkey: string
    createdAt: number
    members: GroupMember[]
    removed?: boolean
  }
}

export interface GroupKey {
  groupId: string
  keyVersion: number
  keyHex: string           // 32 byte hex
}

// Invito a un gruppo Tipo B in attesa di consenso esplicito: group_key ricevuto
// per un gruppo sconosciuto in locale da un mittente non verificabile (vedi
// groupKeyTrust.ts). Persistito in Dexie (pendingGroupInvites) con keyHex cifrata
// at-rest come le chiavi di gruppo, così la decisione sopravvive al reload.
export interface PendingGroupInvite {
  groupId: string
  senderPubkey: string
  keyHex: string
  keyVersion: number
  groupName?: string
  access?: GroupAccess
  receivedAt: number
}

// --- NIP-01 kind:0, profilo utente
export interface NostrProfile {
  pubkey: string
  name?: string
  display_name?: string
  picture?: string
  about?: string
  nip05?: string
  // NIP-05 verification: undefined = non ancora verificato in questa sessione,
  // true = .well-known/nostr.json conferma la mappatura name→pubkey,
  // false = risposta negativa (server down, name assente, pubkey diversa).
  nip05Verified?: boolean
  fetchedAt: number   // unix timestamp, per TTL cache (600s)
  // created_at del kind:0 da cui vengono questi campi. Distinto da fetchedAt,
  // che dice solo QUANDO l'abbiamo scaricato. Serve a due cose: non farsi
  // sovrascrivere un profilo recente da una copia piu' vecchia servita da un
  // altro relay, e non gridare al cambio di identita' per quell'oscillazione.
  // Assente sui profili messi in cache prima che questo campo esistesse.
  eventCreatedAt?: number
  // true = l'ultimo fetch è andato in TIMEOUT (relay lenti, transitorio) → TTL
  // cortissimo per riprovare presto. Distinto dal "nessun profilo" (relay hanno
  // risposto senza kind:0), che usa il TTL normale per non martellarli.
  fetchFailed?: boolean
}

// Estende window per NIP-07
declare global {
  interface Window {
    nostr?: {
      getPublicKey(): Promise<string>
      signEvent(event: object): Promise<object>
      nip44?: {
        encrypt(pubkey: string, plaintext: string): Promise<string>
        decrypt(pubkey: string, ciphertext: string): Promise<string>
      }
    }
  }
}
