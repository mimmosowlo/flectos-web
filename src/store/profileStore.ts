import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { NostrProfile } from '../types/nostr'

const PROFILE_TTL_SECONDS = 600       // 10 minuti per profili con dati
const PROFILE_TTL_NULL_SECONDS = 60  // 60s per profili senza dati (relay non ha risposto)

interface ProfileStore {
  profiles: Record<string, NostrProfile>
  setProfile: (profile: NostrProfile) => void
  getProfile: (pubkey: string) => NostrProfile | null
  isStale: (pubkey: string) => boolean
}

export const useProfileStore = create<ProfileStore>()(
  persist(
    (set, get) => ({
      profiles: {},

      setProfile: (profile) =>
        set((state) => ({
          profiles: { ...state.profiles, [profile.pubkey]: profile }
        })),

      getProfile: (pubkey) => get().profiles[pubkey] ?? null,

      isStale: (pubkey) => {
        const profile = get().profiles[pubkey]
        if (!profile) return true
        const now = Math.floor(Date.now() / 1000)
        const hasData = !!(profile.name || profile.display_name)
        const ttl = hasData ? PROFILE_TTL_SECONDS : PROFILE_TTL_NULL_SECONDS
        return now - profile.fetchedAt > ttl
      }
    }),
    { name: 'nostr-profiles' }
  )
)
