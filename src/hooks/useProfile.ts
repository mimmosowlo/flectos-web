import { useEffect } from 'react'
import { useProfileStore } from '../store/profileStore'
import { fetchAndStoreProfile } from '../lib/nostr/profile'
import type { NostrClient } from '../lib/nostr/client'
import type { NostrProfile } from '../types/nostr'

export function useProfile(
  pubkey: string,
  nostrClient: NostrClient | null
): NostrProfile | null {
  const { getProfile, isStale } = useProfileStore()

  useEffect(() => {
    if (!nostrClient || !pubkey || !isStale(pubkey)) return
    const signal = { cancelled: false }
    fetchAndStoreProfile(nostrClient, pubkey, signal)
      .catch(err => console.warn('[useProfile] fetchProfile errore:', err))
    return () => { signal.cancelled = true }
  }, [pubkey, nostrClient]) // eslint-disable-line

  return getProfile(pubkey)
}
