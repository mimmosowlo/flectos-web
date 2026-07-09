import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { createEncryptedStorage } from '../lib/crypto/encryptedStorage'
import { registerRehydrate } from '../lib/crypto/dbKeyEvents'

interface NicknameStore {
  nicknames: Record<string, string>
  setNickname: (pubkey: string, name: string) => void
  getNickname: (pubkey: string) => string | undefined
}

export const useNicknameStore = create<NicknameStore>()(
  persist(
    (set, get) => ({
      nicknames: {},
      setNickname: (pubkey, name) => {
        const trimmed = name.trim()
        set(state => {
          if (!trimmed) {
            const { [pubkey]: _, ...rest } = state.nicknames
            return { nicknames: rest }
          }
          return { nicknames: { ...state.nicknames, [pubkey]: trimmed } }
        })
      },
      getNickname: (pubkey) => get().nicknames[pubkey],
    }),
    {
      name: 'flectos-nicknames',
      storage: createJSONStorage(createEncryptedStorage),
    }
  )
)

// Ricarica quando la DB key diventa disponibile (cifratura at-rest #11).
registerRehydrate(() => { useNicknameStore.persist.rehydrate() })
