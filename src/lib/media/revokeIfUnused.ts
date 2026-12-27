import { useChatStore } from '../../store/chatStore'
import { useGroupStore } from '../../store/groupStore'
import { revokeDecryptedMediaUrl } from './mediaCrypto'

/**
 * Revokes a decrypted media blob URL ONLY if no remaining loaded DM or group message
 * still references the same remote `mediaUrl` (forwarded/duplicate messages share URLs) [SEC-12].
 */
export function revokeDecryptedMediaUrlIfUnused(
  url: string,
  excludingIds: ReadonlySet<string> = new Set(),
): boolean {
  if (!url) return false
  const dmBuckets = Object.values(useChatStore.getState().messages)
  for (const list of dmBuckets) {
    for (const m of list) {
      if (!excludingIds.has(m.id) && m.mediaUrl === url) return false
    }
  }
  const grpBuckets = Object.values(useGroupStore.getState().groupMessages)
  for (const list of grpBuckets) {
    for (const m of list) {
      if (!excludingIds.has(m.id) && m.mediaUrl === url) return false
    }
  }
  revokeDecryptedMediaUrl(url)
  return true
}
