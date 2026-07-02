import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { LoginMethod } from './authStore'

// Registry persistito degli account noti su questo device. NON contiene chiavi
// private: solo metadati per popolare lo switcher. Le chiavi degli account con
// passkey stanno cifrate (PRF) in `flectos-passkey-<pubkey>`; gli altri richiedono
// il re-inserimento della nsec allo switch.
export interface Account {
  pubkey: string
  loginMethod: LoginMethod
  nickname?: string
  addedAt: number
}

interface AccountsStore {
  accounts: Account[]
  upsertAccount: (a: { pubkey: string; loginMethod: LoginMethod; nickname?: string }) => void
  removeAccount: (pubkey: string) => void
  setNickname: (pubkey: string, nickname: string) => void
}

export const useAccountsStore = create<AccountsStore>()(
  persist(
    (set) => ({
      accounts: [],
      upsertAccount: (a) =>
        set((s) => {
          const existing = s.accounts.find((x) => x.pubkey === a.pubkey)
          if (existing) {
            return {
              accounts: s.accounts.map((x) =>
                x.pubkey === a.pubkey
                  ? { ...x, loginMethod: a.loginMethod, nickname: a.nickname ?? x.nickname }
                  : x
              ),
            }
          }
          return {
            accounts: [
              ...s.accounts,
              { pubkey: a.pubkey, loginMethod: a.loginMethod, nickname: a.nickname, addedAt: Date.now() },
            ],
          }
        }),
      removeAccount: (pubkey) => set((s) => ({ accounts: s.accounts.filter((x) => x.pubkey !== pubkey) })),
      setNickname: (pubkey, nickname) =>
        set((s) => ({ accounts: s.accounts.map((x) => (x.pubkey === pubkey ? { ...x, nickname } : x)) })),
    }),
    {
      name: 'flectos-accounts',
      storage: createJSONStorage(() => localStorage),
    }
  )
)
