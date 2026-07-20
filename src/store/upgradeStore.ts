import { create } from 'zustand'

// Apertura globale del modale di acquisto spazio Blossom: qualsiasi punto (backup,
// upload media, sezione Spazio) può aprirlo con show(). Un solo modale montato in
// alto (GlobalUpgradeModal). `onActivated` opzionale: es. il backup ritenta dopo l'upgrade.
interface UpgradeState {
  open: boolean
  onActivated?: () => void
  show: (onActivated?: () => void) => void
  hide: () => void
}

export const useUpgradeStore = create<UpgradeState>((set) => ({
  open: false,
  onActivated: undefined,
  show: (onActivated) => set({ open: true, onActivated }),
  hide: () => set({ open: false, onActivated: undefined }),
}))
