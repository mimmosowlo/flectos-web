import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { identityScopedPersist } from './identityScopedPersist'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'
import type { NostrProfile } from '../types/nostr'

const PROFILE_TTL_SECONDS = 600        // 10 min per profili con dati
const PROFILE_TTL_NULL_SECONDS = 60    // 60s per "nessun profilo" (relay ha risposto, niente kind:0)
const PROFILE_TTL_FAILED_SECONDS = 15  // 15s dopo un TIMEOUT (relay lenti) → riprova presto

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
        const ttl = hasData
          ? PROFILE_TTL_SECONDS
          : profile.fetchFailed
            ? PROFILE_TTL_FAILED_SECONDS
            : PROFILE_TTL_NULL_SECONDS
        return now - profile.fetchedAt > ttl
      }
    }),
    {
      name: 'nostr-profiles',
      ...identityScopedPersist<ProfileStore>('nostr-profiles', () => ({ profiles: {} }), {
        // La cache profili usa uno storage ASINCRONO (cifrato): l'idratazione si
        // risolve DOPO che i primi fetch hanno già popolato lo store in memoria. Il
        // merge di default di zustand sovrascriverebbe i profili freschi con quelli
        // persistiti (vecchi/vuoti) → i nomi tornerebbero npub. Qui uniamo per pubkey
        // tenendo la voce più recente per fetchedAt, così non si perde mai un fetch.
        merge: (persisted, current) => {
          const p = (persisted as Partial<ProfileStore> | undefined)?.profiles ?? {}
          const merged: Record<string, NostrProfile> = { ...p }
          for (const [pubkey, prof] of Object.entries(current.profiles)) {
            const existing = merged[pubkey]
            if (!existing || prof.fetchedAt >= existing.fetchedAt) merged[pubkey] = prof
          }
          return { ...current, profiles: merged }
        },
      }),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useProfileStore.persist.rehydrate() })
