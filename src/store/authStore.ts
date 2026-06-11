import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { storeKeyBytes, zeroizeKeyBytes } from '../lib/crypto/keys'
import { deleteAllMessages } from '../lib/db/database'

export type LoginMethod = 'generated' | 'nsec' | 'nip07'

export interface AuthState {
  publicKey: string
  privateKey: string | null
  loginMethod: LoginMethod
}

interface AuthStore extends AuthState {
  isAuthenticated: boolean
  needsPrivateKey: boolean
  setAuth: (state: AuthState) => Promise<void>
  restorePrivateKey: (privateKey: string) => Promise<void>
  logout: () => void
}

export const useAuthStore = create<AuthStore>()(
  persist(
    (set) => ({
      publicKey: '',
      privateKey: null,
      loginMethod: 'generated',
      isAuthenticated: false,
      needsPrivateKey: false,

      setAuth: async (state) => {
        if (state.privateKey) await storeKeyBytes(state.privateKey)
        set({ ...state, isAuthenticated: true, needsPrivateKey: false })
      },

      restorePrivateKey: async (privateKey) => {
        await storeKeyBytes(privateKey)
        set({ privateKey, needsPrivateKey: false })
      },

      logout: () => {
        zeroizeKeyBytes()
        // Cancella i messaggi decifrati da IndexedDB in background (fire-and-forget).
        // L'utente è già disconnesso (isAuthenticated=false) prima che la Promise
        // si risolva, ma la transazione IndexedDB è garantita dal browser.
        deleteAllMessages().catch(() => {})
        set({
          publicKey: '',
          privateKey: null,
          loginMethod: 'generated',
          isAuthenticated: false,
          needsPrivateKey: false,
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
        // privateKey ESCLUSA intenzionalmente
      }),
      onRehydrateStorage: () => (state) => {
        if (!state || !state.publicKey) return
        state.isAuthenticated = true
        if (state.loginMethod !== 'nip07') {
          state.needsPrivateKey = true
          state.privateKey = null
        }
      },
    }
  )
)
