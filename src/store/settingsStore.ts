import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const DEFAULT_UPLOAD_SERVER = 'https://nostr.build/api/v2/upload/files'

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  uploadServer: string
  setShowExternalAvatars: (v: boolean) => void
  setShowConversationPreview: (v: boolean) => void
  setUploadServer: (url: string) => void
  resetUploadServer: () => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      showExternalAvatars: false,
      showConversationPreview: true,
      uploadServer: DEFAULT_UPLOAD_SERVER,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
      setUploadServer: (uploadServer) => set({ uploadServer }),
      resetUploadServer: () => set({ uploadServer: DEFAULT_UPLOAD_SERVER }),
    }),
    { name: 'nostr-settings' }
  )
)
