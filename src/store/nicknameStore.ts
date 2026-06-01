import { create } from 'zustand'
import { persist } from 'zustand/middleware'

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
    { name: 'flectos-nicknames' }
  )
)
