import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { storeKeyBytes, zeroizeKeyBytes } from '../lib/crypto/keys'
import { deleteAllMessages } from '../lib/db/database'

export type LoginMethod = 'generated' | 'nsec' | 'nip07'

export interface AuthState {
  publicKey: string
  loginMethod: LoginMethod
}

interface AuthStore extends AuthState {
  isAuthenticated: boolean
  needsPrivateKey: boolean
  hasKey: boolean
  setAuth: (state: AuthState & { privateKey?: string | null }) => Promise<void>
  restorePrivateKey: (privateKey: string) => Promise<void>
  logout: () => void
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set) => ({
      publicKey: '',
      loginMethod: 'generated',
      isAuthenticated: false,
      needsPrivateKey: false,
      hasKey: false,

      setAuth: async (state) => {
        if (state.privateKey) {
          await storeKeyBytes(state.privateKey)
          set({ publicKey: state.publicKey, loginMethod: state.loginMethod, isAuthenticated: true, needsPrivateKey: false, hasKey: true })
        } else {
          set({ publicKey: state.publicKey, loginMethod: state.loginMethod, isAuthenticated: true, needsPrivateKey: false, hasKey: false })
        }
      },

      restorePrivateKey: async (privateKey) => {
        await storeKeyBytes(privateKey)
        set({ needsPrivateKey: false, hasKey: true })
      },

      logout: () => {
        zeroizeKeyBytes().catch(() => {})
        // Cancella i messaggi decifrati da IndexedDB in background (fire-and-forget).
        deleteAllMessages().catch(() => {})
        set({
          publicKey: '',
          loginMethod: 'generated',
          isAuthenticated: false,
          needsPrivateKey: false,
          hasKey: false,
        })
        useAuthStore.persist.clearStorage()
      },
    }),
    {
      name: 'nostr-auth',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        publicKey: state.publicKey,
        loginMethod: state.loginMethod,
        // privateKey ESCLUSA intenzionalmente — hasKey non persiste (viene ricaricato al login)
      }),
      onRehydrateStorage: () => (state) => {
        if (!state || !state.publicKey) return
        state.isAuthenticated = true
        if (state.loginMethod !== 'nip07') {
          state.needsPrivateKey = true
          state.hasKey = false
        } else {
          state.hasKey = false // NIP-07 non ha una key locale
        }
      },
    }
  )
)
