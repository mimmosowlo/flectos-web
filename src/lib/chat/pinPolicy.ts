// Pure convergence policy for synced pinned messages (Web & Android parity).
// See docs/wire-format.md section 7.

export const MAX_PINNED_PER_CONVERSATION = 10
export const MAX_STORED_PINS_PER_CONVERSATION = 50
export const MAX_PIN_TARGET_ID_LEN = 128

export interface PinRecord {
  targetId: string
  pinned: boolean
  updatedAt: number
  pinnedBy: string
}

/**
 * Last-write-wins merge rule with deterministic unpin tie-break:
 * - Older timestamp is ignored (prevents stale relay replays from flipping state).
 * - Newer timestamp wins.
 * - Equal timestamp applies only when unpinning an active pin.
 */
export function shouldApplyPinUpdate(
  existing: PinRecord | undefined,
  incoming: { pinned: boolean; updatedAt: number },
): boolean {
  if (!Number.isFinite(incoming.updatedAt) || incoming.updatedAt <= 0) return false
  if (!existing) return true
  if (incoming.updatedAt < existing.updatedAt) return false
  if (incoming.updatedAt > existing.updatedAt) return true
  return existing.pinned && !incoming.pinned
}

/** Monotonic timestamp so rapid pin -> unpin -> pin within the same second converges. */
export function nextPinTimestamp(
  existing: PinRecord | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): number {
  const safeNow = Number.isFinite(nowSec) && nowSec > 0 ? Math.floor(nowSec) : Math.floor(Date.now() / 1000)
  if (!existing || !Number.isFinite(existing.updatedAt)) return safeNow
  return Math.max(safeNow, Math.floor(existing.updatedAt) + 1)
}

/**
 * Bounds stored records per conversation: keeps newest active pins (up to
 * MAX_PINNED_PER_CONVERSATION) and fills the remaining slots with newest unpin
 * tombstones (up to MAX_STORED_PINS_PER_CONVERSATION total).
 */
export function pruneConversationPins(entries: Record<string, PinRecord>): Record<string, PinRecord> {
  const all = Object.values(entries)
  if (all.length === 0) return {}

  const byNewest = (a: PinRecord, b: PinRecord) =>
    b.updatedAt - a.updatedAt || a.targetId.localeCompare(b.targetId)

  const active = all.filter((e) => e.pinned).sort(byNewest).slice(0, MAX_PINNED_PER_CONVERSATION)
  const remainingSlots = Math.max(0, MAX_STORED_PINS_PER_CONVERSATION - active.length)
  const tombstones = all.filter((e) => !e.pinned).sort(byNewest).slice(0, remainingSlots)

  const out: Record<string, PinRecord> = {}
  for (const item of active) out[item.targetId] = item
  for (const item of tombstones) out[item.targetId] = item
  return out
}

/** Active pinned records ordered newest pinned first (capped at MAX_PINNED_PER_CONVERSATION). */
export function activePinnedRecords(entries: Record<string, PinRecord> | undefined): PinRecord[] {
  if (!entries) return []
  return Object.values(entries)
    .filter((e) => e.pinned)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.targetId.localeCompare(b.targetId))
    .slice(0, MAX_PINNED_PER_CONVERSATION)
}
