import type { DecryptedMessage } from '../../types/nostr'

export function hasMessageTime(m:{createdAt:unknown}): boolean {
  return typeof m.createdAt==='number' && Number.isFinite(m.createdAt) && Math.abs(m.createdAt)<=8_640_000_000_000
}
/** Derived order only: legacy source values stay untouched in storage/backup. */
export function messageTime(m:{createdAt:number}): number {return hasMessageTime(m) ? m.createdAt : 0}
export interface MessageCursor {time:number;id:string}
export function compareCursor(a:MessageCursor,b:MessageCursor):number {
  return a.time-b.time || (a.id<b.id?-1:a.id>b.id?1:0)
}
export function compareMessages(a:DecryptedMessage,b:DecryptedMessage):number {
  return compareCursor({time:messageTime(a),id:a.id},{time:messageTime(b),id:b.id})
}
