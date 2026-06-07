import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  setShowExternalAvatars: (v: boolean) => void
  setShowConversationPreview: (v: boolean) => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      showExternalAvatars: false,
      showConversationPreview: true,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
    }),
    { name: 'nostr-settings' }
  )
)
