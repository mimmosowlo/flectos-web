import Dexie, { type Table } from 'dexie'
import type { DecryptedMessage } from '../../types/nostr'

export class NostrDB extends Dexie {
  messages!: Table<DecryptedMessage, string>

  constructor() {
    super('nostr-chat-v1')
    this.version(1).stores({
      messages: 'id, conversationId, senderPubkey, createdAt'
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

export async function deleteMessageById(id: string): Promise<void> {
  await db.messages.delete(id)
}

export async function deleteMessagesByConversation(contactPubkey: string): Promise<void> {
  await db.messages.where('conversationId').equals(contactPubkey).delete()
}

// FIX S32: sort in JS invece di orderBy(...).reverse() di Dexie —
// il comportamento di .reverse() su index scan varia tra browser/versioni.
// Ordiniamo esplicitamente per createdAt desc e prendiamo il primo per conversazione.
export async function getLatestMessagePerConversation(): Promise<DecryptedMessage[]> {
  const all = await db.messages.toArray()
  all.sort((a, b) => b.createdAt - a.createdAt)
  const seen = new Set<string>()
  const result: DecryptedMessage[] = []
  for (const msg of all) {
    if (!seen.has(msg.conversationId)) {
      seen.add(msg.conversationId)
      result.push(msg)
    }
  }
  return result
}
