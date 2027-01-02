import { useSettingsStore } from '../../store/settingsStore'
import { buildFallbackBlobUrls } from './blossomList'

type RemoteBlossomFetcher = (pubkey: string) => Promise<string[]>

let remoteFetcher: RemoteBlossomFetcher | null = null

/** Registers the active NostrClient's BUD-03 (kind:10063) fetcher for download fallback. */
export function registerBlossomServerFetcher(fn: RemoteBlossomFetcher | null): void {
  remoteFetcher = fn
}

/**
 * Resolves fallback Blossom URLs for a failed primary blob download.
 * Combines the user's configured fallback/primary servers with the sender's
 * BUD-03 (`kind:10063`) list (fetched lazily only when the primary URL fails).
 */
export async function resolveFallbackMediaUrls(
  primaryUrl: string,
  expectedHash: string,
  senderPubkey?: string,
): Promise<string[]> {
  if (!expectedHash || !/^[0-9a-f]{64}$/i.test(expectedHash.trim())) return []
  const settings = useSettingsStore.getState()
  const candidates: string[] = [
    ...settings.blossomFallbackServers,
    settings.blossomServer,
  ]
  if (senderPubkey && remoteFetcher && /^[0-9a-f]{64}$/i.test(senderPubkey.trim())) {
    const remote = await remoteFetcher(senderPubkey.toLowerCase()).catch(() => [])
    candidates.push(...remote)
  }
  return buildFallbackBlobUrls(primaryUrl, expectedHash, candidates)
}
