import Dexie, { type Table } from 'dexie'
import type { DecryptedMessage } from '../../types/nostr'

export const HISTORY_PAGE_SIZE = 100
import { messageTime, compareCursor, type MessageCursor } from '../chat/messageOrder'
export { messageTime, compareCursor, compareMessages, type MessageCursor } from '../chat/messageOrder'
export interface MessageMeta extends MessageCursor {
  conversationId: string; own: number; failed: number; groupId?: string
}
export interface ConversationMeta {
  conversationId: string; lastId: string; unreadCount: number; firstUnreadId?: string; lastOwnId?: string
}
export interface HistoryState { key: string; cursor?: string; complete: boolean }
export interface HistoryTables {
  messages: Table<DecryptedMessage, string>
  messageMeta: Table<MessageMeta, string>
  conversationMeta: Table<ConversationMeta, string>
  historyState: Table<HistoryState, string>
}
export function messageMeta(m: DecryptedMessage): MessageMeta {
  return { id:m.id, conversationId:m.conversationId, time:messageTime(m), own:m.isOwn ? 1 : 0, failed:m.isOwn && m.sendState==='failed' ? 1 : 0,
    ...(m.groupId ? {groupId:m.groupId} : {}) }
}
function lastOf<T>(rows: T[]): T | undefined { return rows[rows.length-1] }
const low = (id: string) => [id,Dexie.minKey,Dexie.minKey]
const high = (id: string) => [id,Dexie.maxKey,Dexie.maxKey]
const key = (id: string, c: MessageCursor) => [id,c.time,c.id]

/** Only metadata is materialized: 1 latest + 1 sent + 1 unread row per chat.
 * count() uses the native index count; no message bodies or history arrays.
 * Must run in the same transaction as the changed messages/metadata.
 */
export async function deriveConversation(
  tables: HistoryTables, id: string, pending: readonly DecryptedMessage[] = [],
): Promise<ConversationMeta | undefined> {
  const overrides=new Set(pending.map(m=>m.id))
  const indexed=tables.messageMeta
  const latest=await indexed.where('[conversationId+time+id]').between(low(id),high(id),true,true)
    .reverse().filter(m=>!overrides.has(m.id)).first()
  const sent=await indexed.where('[conversationId+own+time+id]')
    .between([id,1,Dexie.minKey,Dexie.minKey],[id,1,Dexie.maxKey,Dexie.maxKey],true,true)
    .reverse().filter(m=>!overrides.has(m.id)).first()
  const extras=pending.map(messageMeta)
  const last=lastOf([...(latest ? [latest] : []),...extras].sort(compareCursor))
  if (!last) return undefined
  const lastOwn=lastOf([...(sent ? [sent] : []),...extras.filter(m=>m.own===1)].sort(compareCursor))
  const received=()=>indexed.where('[conversationId+own+time+id]').between(
    lastOwn ? [id,0,lastOwn.time,lastOwn.id] : [id,0,Dexie.minKey,Dexie.minKey],
    [id,0,Dexie.maxKey,Dexie.maxKey],!lastOwn,true,
  )
  let unread=await received().count()
  // An overlay update replaces the persisted row rather than counting twice.
  for (const m of extras) {
    const old=await indexed.get(m.id)
    if (old?.conversationId===id && old.own===0 && (!lastOwn || compareCursor(old,lastOwn)>0)) unread--
    if (m.own===0 && (!lastOwn || compareCursor(m,lastOwn)>0)) unread++
  }
  const first=await received().filter(m=>!overrides.has(m.id)).first()
  const firstUnread=[...(first ? [first] : []),...extras.filter(m=>m.own===0 && (!lastOwn || compareCursor(m,lastOwn)>0))].sort(compareCursor)[0]
  return {conversationId:id,lastId:last.id,unreadCount:Math.max(0,unread),
    ...(lastOwn ? {lastOwnId:lastOwn.id} : {}),
    ...(firstUnread ? {firstUnreadId:firstUnread.id} : {})}
}
export async function refreshConversation(tables: HistoryTables, id: string): Promise<void> {
  const summary=await deriveConversation(tables,id)
  if (summary) await tables.conversationMeta.put(summary)
  else await tables.conversationMeta.delete(id)
}
export async function indexMessages(tables: HistoryTables, rows: readonly DecryptedMessage[]): Promise<void> {
  rows=rows.filter(m=>typeof m.id==='string' && typeof m.conversationId==='string')
  const conversations=new Set(rows.map(m=>m.conversationId))
  // An upsert can move a locally restored row: repair its old summary too.
  const oldRows=await tables.messageMeta.bulkGet(rows.map(m=>m.id))
  for (const old of oldRows) if (old) conversations.add(old.conversationId)
  if (rows.length) await tables.messageMeta.bulkPut(rows.map(messageMeta))
  for (const id of conversations) await refreshConversation(tables,id)
}

export interface HistoryPage {
  messages: DecryptedMessage[]; first?: MessageCursor; last?: MessageCursor
  hasOlder: boolean; hasNewer: boolean; targetMissing?: boolean
}
export interface HistoryQuery { before?: MessageCursor; after?: MessageCursor; aroundId?: string; limit?: number }

/** The caller holds a metadata/messages read transaction. Overlay stays in
 * memory; no plaintext preview or search index is persisted by pagination.
 */
export async function readHistoryPage(
  tables: HistoryTables, id: string, pending: readonly DecryptedMessage[], options: HistoryQuery = {},
): Promise<HistoryPage> {
  const requested=options.limit ?? HISTORY_PAGE_SIZE
  const size=Number.isFinite(requested) ? Math.min(HISTORY_PAGE_SIZE,Math.max(1,Math.floor(requested))) : HISTORY_PAGE_SIZE
  const overrides=new Set(pending.map(m=>m.id))
  const extra=pending.map(messageMeta)
  async function select(before?: MessageCursor,after?: MessageCursor,limit=size) {
    if (limit<=0) return []
    const rows=await tables.messageMeta.where('[conversationId+time+id]')
      .between(after ? key(id,after) : low(id),before ? key(id,before) : high(id),!after,!before)
      [after ? 'clone' : 'reverse']().filter(m=>!overrides.has(m.id)).limit(limit).toArray()
    const merged=[...rows,...extra.filter(m=>(!before || compareCursor(m,before)<0) && (!after || compareCursor(m,after)>0))].sort(compareCursor)
    return after ? merged.slice(0,limit) : merged.slice(-limit)
  }
  let rows: MessageMeta[]
  let targetMissing=false
  if (options.aroundId) {
    const target=extra.find(m=>m.id===options.aroundId) ?? await tables.messageMeta.get(options.aroundId)
    if (!target || target.conversationId!==id) {targetMissing=true;rows=await select()}
    else {
      const leftSize=Math.floor(size/2)
      const left=leftSize ? await select(target,undefined,leftSize) : []
      const rightSize=size-left.length-1
      const right=rightSize ? await select(undefined,target,rightSize) : []
      rows=[...left,target,...right]
    }
  } else rows=await select(options.before,options.after)
  const first=rows[0],last=rows[rows.length-1]
  const previous=await tables.messageMeta.bulkGet(extra.map(m=>m.id))
  async function sideCount(cursor:MessageCursor|undefined,older:boolean) {
    if (!cursor) return 0
    const relation=(m:MessageMeta)=>m.conversationId===id && (older ? compareCursor(m,cursor)<0 : compareCursor(m,cursor)>0)
    let count=await tables.messageMeta.where('[conversationId+time+id]')
      .between(older?low(id):key(id,cursor),older?key(id,cursor):high(id),older,!older).count()
    for (const old of previous) if (old && relation(old)) count--
    for (const row of extra) if (relation(row)) count++
    return count
  }
  const hasOlder=(await sideCount(first,true))>0,hasNewer=(await sideCount(last,false))>0
  const overlay=new Map(pending.map(m=>[m.id,m]))
  const messages: DecryptedMessage[]=[]
  for (const row of rows) {
    const value=overlay.get(row.id) ?? await tables.messages.get(row.id)
    if (value) messages.push(value)
  }
  return {messages,first,last,hasOlder,hasNewer,...(targetMissing?{targetMissing:true}:{})}
}
