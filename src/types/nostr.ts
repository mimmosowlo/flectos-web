// Tipi condivisi in tutta l'app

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
  conversationId: string   // pubkey del contatto
  senderPubkey: string
  content: string
  mediaUrl?: string
  mediaType?: 'image' | 'audio' | 'video' | 'file'
  createdAt: number        // unix timestamp
  isOwn: boolean
  rumorId?: string         // id del kind:14 rumor — uguale per mittente e destinatario, usato per i tag "e" di reply
  replyToId?: string       // rumorId del messaggio a cui si risponde (corrisponde al tag ["e", ...] NIP-17)
  replyToContent?: string  // anteprima del messaggio citato (max 100 char)
  replyToIsOwn?: boolean   // true se il messaggio citato è del mittente corrente
}

export interface Conversation {
  contactPubkey: string
  lastMessage?: DecryptedMessage
  unreadCount: number
}

// NIP-01 kind:0 — profilo utente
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
  fetchedAt: number   // unix timestamp — per TTL cache (600s)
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
