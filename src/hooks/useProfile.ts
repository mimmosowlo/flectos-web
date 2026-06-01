import { useEffect } from 'react'
import { useProfileStore } from '../store/profileStore'
import type { NostrClient } from '../lib/nostr/client'
import type { NostrProfile } from '../types/nostr'

export function useProfile(
  pubkey: string,
  nostrClient: NostrClient | null
): NostrProfile | null {
  const { getProfile, setProfile, isStale } = useProfileStore()

  useEffect(() => {
    if (!nostrClient || !pubkey || !isStale(pubkey)) return

    let cancelled = false

    nostrClient.fetchProfile(pubkey).then((event) => {
      if (cancelled || !event) return
      try {
        const meta = JSON.parse(event.content)
        // Fix SEC-4: accetta solo URL HTTPS per le immagini profilo — previene tracking pixel
        // e l'uso di schemi arbitrari (javascript:, data:, ecc.)
        const pictureUrl = typeof meta.picture === 'string' && /^https:\/\/.+/.test(meta.picture)
          ? meta.picture
          : undefined
        setProfile({
          pubkey,
          name: meta.name,
          display_name: meta.display_name,
          picture: pictureUrl,
          about: meta.about,
          nip05: meta.nip05,
          fetchedAt: Math.floor(Date.now() / 1000)
        })
      } catch {
        // kind:0 malformato: segna comunque fetchedAt per rispettare TTL
        setProfile({ pubkey, fetchedAt: Math.floor(Date.now() / 1000) })
      }
    })

    return () => { cancelled = true }
  }, [pubkey, nostrClient]) // eslint-disable-line

  return getProfile(pubkey)
}
