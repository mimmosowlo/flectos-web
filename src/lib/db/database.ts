import Dexie, { type Table } from 'dexie'
import type { DecryptedMessage } from '../../types/nostr'

export class NostrDB extends Dexie {
  messages!: Table<DecryptedMessage, string>

  constructor() {
    super('nostr-chat-v1')
    this.version(1).stores({
      messages: 'id, conversationId, senderPubkey, createdAt'
    })
    // v2: aggiunge indice su rumorId per lookup efficiente delle reply
    this.version(2).stores({
      messages: 'id, conversationId, senderPubkey, createdAt, rumorId'
    })
  }
}

export const db = new NostrDB()

export async function saveMessage(msg: DecryptedMessage): Promise<void> {
  try {
    await db.messages.put(msg)
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'unknown'
    throw new Error(`saveMessage failed: ${reason}`)
  }
}

export async function getMessagesByConversation(
  contactPubkey: string
): Promise<DecryptedMessage[]> {
  return db.messages
    .where('conversationId')
    .equals(contactPubkey)
    .sortBy('createdAt')
}

export async function searchMessages(query: string): Promise<DecryptedMessage[]> {
  const q = query.toLowerCase().trim()
  if (!q) return []
  return db.messages
    .filter(msg => msg.content.toLowerCase().includes(q))
    .toArray()
}

export async function existsById(id: string): Promise<boolean> {
  return (await db.messages.get(id)) !== undefined
}

export async function getMessageById(id: string): Promise<DecryptedMessage | undefined> {
  return db.messages.get(id)
}

export async function getMessageByRumorId(rumorId: string): Promise<DecryptedMessage | undefined> {
  return db.messages.where('rumorId').equals(rumorId).first()
}

// Trova le risposte che citano rumorId ma non hanno ancora replyToContent
// (caso: risposta arrivata prima del messaggio originale per via dei timestamp casuali NIP-59)
export async function getPendingRepliesForRumorId(rumorId: string): Promise<DecryptedMessage[]> {
  return db.messages
    .filter(msg => msg.replyToId === rumorId && msg.replyToContent == null)
    .toArray()
}

export async function deleteMessageById(id: string): Promise<void> {
  await db.messages.delete(id)
}

export async function deleteMessagesByConversation(contactPubkey: string): Promise<void> {
  await db.messages.where('conversationId').equals(contactPubkey).delete()
}

export async function deleteAllMessages(): Promise<void> {
  await db.messages.clear()
}

// Recupera l'ultimo messaggio per ogni conversazione usando N query indicizzate
// su conversationId invece di un full table scan. Evita di caricare in memoria
// tutti i messaggi quando le conversazioni sono poche ma i messaggi sono molti.
export async function getLatestMessagePerConversation(): Promise<DecryptedMessage[]> {
  const conversationIds = (await db.messages.orderBy('conversationId').uniqueKeys()) as string[]
  const latestMessages = await Promise.all(
    conversationIds.map(id =>
      db.messages
        .where('conversationId').equals(id)
        .sortBy('createdAt')
        .then(msgs => msgs[msgs.length - 1])
    )
  )
  return latestMessages.filter((m): m is DecryptedMessage => m !== undefined)
}
