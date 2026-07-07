import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const DEFAULT_UPLOAD_SERVER = 'https://nostr.build/api/v2/upload/files'
// Server Blossom per i MEDIA CIFRATI (E2EE): i server NIP-96 rifiutano il
// ciphertext octet-stream, Blossom lo accetta (store di blob per SHA-256).
export const DEFAULT_BLOSSOM_SERVER = 'https://blossom.primal.net'

interface SettingsState {
  showExternalAvatars: boolean
  showConversationPreview: boolean
  uploadServer: string
  blossomServer: string
  setShowExternalAvatars: (v: boolean) => void
  setShowConversationPreview: (v: boolean) => void
  setUploadServer: (url: string) => void
  resetUploadServer: () => void
  setBlossomServer: (url: string) => void
  resetBlossomServer: () => void
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      showExternalAvatars: false,
      showConversationPreview: true,
      uploadServer: DEFAULT_UPLOAD_SERVER,
      blossomServer: DEFAULT_BLOSSOM_SERVER,
      setShowExternalAvatars: (showExternalAvatars) => set({ showExternalAvatars }),
      setShowConversationPreview: (showConversationPreview) => set({ showConversationPreview }),
      setUploadServer: (uploadServer) => set({ uploadServer }),
      resetUploadServer: () => set({ uploadServer: DEFAULT_UPLOAD_SERVER }),
      setBlossomServer: (blossomServer) => set({ blossomServer }),
      resetBlossomServer: () => set({ blossomServer: DEFAULT_BLOSSOM_SERVER }),
    }),
    { name: 'nostr-settings' }
  )
)
