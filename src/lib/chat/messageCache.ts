import type { DecryptedMessage } from '../../types/nostr'
import { compareMessages } from './messageOrder'

export const MESSAGE_CACHE_ROWS=200
export const MESSAGE_CACHE_CONVERSATIONS=12
/** This is a live delivery cache, never the outbox or the source of history.
 * Deferred writes remain in the identity overlay; persisted pages live in IDB.
 */
export function cacheMessages(
  cache:Record<string,DecryptedMessage[]>,id:string,rows:DecryptedMessage[],active:string|null,
): Record<string,DecryptedMessage[]> {
  const {[id]:_old,...next}=cache
  next[id]=rows.sort(compareMessages).slice(-MESSAGE_CACHE_ROWS)
  const ids=Object.keys(next)
  while (ids.length>MESSAGE_CACHE_CONVERSATIONS) {
    const index=ids.findIndex(key=>key!==active && key!==id)
    if (index<0) break
    delete next[ids[index]];ids.splice(index,1)
  }
  return next
}
