import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

export type LoginMethod = 'generated' | 'nsec' | 'nip07'

export interface AuthState {
  publicKey: string
  privateKey: string | null
  loginMethod: LoginMethod
}

interface AuthStore extends AuthState {
  isAuthenticated: boolean
  needsPrivateKey: boolean
  setAuth: (state: AuthState) => void
  restorePrivateKey: (privateKey: string) => void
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

      setAuth: (state) =>
        set({ ...state, isAuthenticated: true, needsPrivateKey: false }),

      restorePrivateKey: (privateKey) =>
        set({ privateKey, needsPrivateKey: false }),

      logout: () => {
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
