import { create } from 'zustand'
import { isDesktop } from '../lib/desktop/bridge'

export type DesktopLockPhase = 'browser' | 'initializing' | 'locked' | 'unlocked'

interface DesktopLockStore {
  phase: DesktopLockPhase
  setPhase: (phase: DesktopLockPhase) => void
  syncFromBridge: (locked: boolean) => void
  resetForTest: (phase: DesktopLockPhase) => void
}

function initialPhase(): DesktopLockPhase {
  return isDesktop() ? 'initializing' : 'browser'
}

export const useDesktopLockStore = create<DesktopLockStore>()((set) => ({
  phase: initialPhase(),
  setPhase: (phase) => set({ phase }),
  syncFromBridge: (locked) => set({ phase: locked ? 'locked' : 'unlocked' }),
  resetForTest: (phase) => set({ phase }),
}))
