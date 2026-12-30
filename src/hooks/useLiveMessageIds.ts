import { useRef } from 'react'

const EMPTY_LIVE_IDS: ReadonlySet<string> = new Set()

/**
 * Detects strictly newly appended live message IDs compared to the previous tail.
 * Older history prepended at the top or jumping to an unrelated window returns [].
 */
export function detectAppendedLiveIds(
  knownIds: ReadonlySet<string>,
  prevTailId: string | null,
  nextIds: readonly string[],
): string[] {
  if (nextIds.length === 0) return []
  if (prevTailId === null) {
    return nextIds.filter((id) => !knownIds.has(id))
  }
  const tailIdx = nextIds.lastIndexOf(prevTailId)
  if (tailIdx === -1) {
    const lastId = nextIds[nextIds.length - 1]
    if (nextIds.length <= 3 && !knownIds.has(lastId)) return [lastId]
    return []
  }
  return nextIds.slice(tailIdx + 1).filter((id) => !knownIds.has(id))
}

/**
 * Tracks message IDs that arrived live while a conversation is open, so only
 * newly sent/received bubbles animate on entry.
 */
export function useLiveMessageIds(
  conversationKey: string,
  ids: readonly string[],
  loading: boolean,
): ReadonlySet<string> {
  const initializedKeyRef = useRef<string | null>(null)
  const knownIdsRef = useRef<Set<string>>(new Set())
  const prevTailRef = useRef<string | null>(null)
  const liveIdsRef = useRef<Set<string>>(new Set())

  if (loading || initializedKeyRef.current !== conversationKey) {
    if (loading) {
      initializedKeyRef.current = null
      knownIdsRef.current.clear()
      liveIdsRef.current.clear()
      prevTailRef.current = null
      return EMPTY_LIVE_IDS
    }
    knownIdsRef.current = new Set(ids)
    liveIdsRef.current = new Set()
    prevTailRef.current = ids.length > 0 ? ids[ids.length - 1] : null
    initializedKeyRef.current = conversationKey
    return EMPTY_LIVE_IDS
  }

  const appended = detectAppendedLiveIds(knownIdsRef.current, prevTailRef.current, ids)
  for (const id of appended) liveIdsRef.current.add(id)
  for (const id of ids) knownIdsRef.current.add(id)
  if (ids.length > 0) prevTailRef.current = ids[ids.length - 1]

  return liveIdsRef.current
}
