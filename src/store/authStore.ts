import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { storeKeyBytes, zeroizeKeyBytes } from '../lib/crypto/keys'
import { deleteAllData } from '../lib/db/database'
import { restoreBunkerSession, disconnectBunker } from '../lib/nostr/remoteSigner'

export type LoginMethod = 'generated' | 'nsec' | 'nip07' | 'nip46'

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

      logout: async () => {
        zeroizeKeyBytes().catch(() => {})
        // Chiude e dimentica un'eventuale sessione NIP-46 (no-op se assente).
        disconnectBunker()
        set({
          publicKey: '',
          loginMethod: 'generated',
          isAuthenticated: false,
          needsPrivateKey: false,
          hasKey: false,
        })
        useAuthStore.persist.clearStorage()
        // Wipe completo e ATTESO di tutti i dati locali (messaggi + gruppi + membri
        // + chiavi). L'await chiude la race col login successivo (prima
        // deleteAllMessages era fire-and-forget e poteva sovrapporsi alle scritture
        // della nuova identità); include le tabelle di gruppo, prima mai pulite.
        await deleteAllData().catch(() => {})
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
        if (state.loginMethod === 'nip07') {
          state.hasKey = false // NIP-07 non ha una key locale
        } else if (state.loginMethod === 'nip46') {
          state.hasKey = false // chiave nel signer remoto
          // Riconnette il bunker dalla sessione persistita. Se manca (storage
          // ripulita), il signer non sarà disponibile e i metodi falliranno con
          // "Sessione NIP-46 non attiva" → l'utente riaccede.
          restoreBunkerSession()
        } else {
          state.needsPrivateKey = true
          state.hasKey = false
        }
      },
    }
  )
)
