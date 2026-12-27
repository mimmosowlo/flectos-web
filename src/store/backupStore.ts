import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// Stato del backup cifrato (Fase 2). `autoEnabled` è opt-in (default OFF): come
// syncBlocks/syncContacts, caricare dati, pur cifrati, su un server è una scelta
// deliberata. Il progresso è PER-IDENTITÀ (lastBackupAt/changesSinceBackup per
// pubkey): l'auto-trigger di un'identità non deve dipendere da un'altra.

interface BackupProgress {
  lastBackupAt: number // epoch sec, 0 = mai
  changesSinceBackup: number
}

interface BackupState {
  autoEnabled: boolean
  byPubkey: Record<string, BackupProgress>
  setAutoEnabled: (v: boolean) => void
  markChange: (pubkey: string) => void
  markBackupDone: (pubkey: string, at: number) => void
  clearOwner: (pubkey: string) => void
  progressFor: (pubkey: string) => BackupProgress
}

const EMPTY: BackupProgress = { lastBackupAt: 0, changesSinceBackup: 0 }

export const useBackupStore = create<BackupState>()(
  persist(
    (set, get) => ({
      autoEnabled: false,
      byPubkey: {},
      setAutoEnabled: (autoEnabled) => set({ autoEnabled }),
      markChange: (pubkey) =>
        set((s) => {
          const cur = s.byPubkey[pubkey] ?? EMPTY
          return { byPubkey: { ...s.byPubkey, [pubkey]: { ...cur, changesSinceBackup: cur.changesSinceBackup + 1 } } }
        }),
      markBackupDone: (pubkey, at) =>
        set((s) => ({ byPubkey: { ...s.byPubkey, [pubkey]: { lastBackupAt: at, changesSinceBackup: 0 } } })),
      clearOwner: (pubkey) =>
        set((s) => {
          if (!(pubkey in s.byPubkey)) return s
          const next = { ...s.byPubkey }
          delete next[pubkey]
          return { byPubkey: next }
        }),
      progressFor: (pubkey) => get().byPubkey[pubkey] ?? EMPTY,
    }),
    { name: 'flectos-backup' }
  )
)
