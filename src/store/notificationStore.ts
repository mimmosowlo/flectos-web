// src/store/notificationStore.ts
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type PermissionStatus = 'granted' | 'denied' | 'default' | 'unsupported'

interface NotificationState {
  permissionStatus: PermissionStatus
  enabled: boolean          // toggle manuale: anche se granted, l'utente può disabilitare
  showPreview: boolean      // Fix SEC-9: se false, nasconde il testo del messaggio nella notifica
  promptDismissed: boolean  // l'utente ha chiuso il banner con "Non ora": non riproporlo
  setPermissionStatus: (status: PermissionStatus) => void
  setEnabled: (enabled: boolean) => void
  setShowPreview: (show: boolean) => void
  setPromptDismissed: (dismissed: boolean) => void
}

export const useNotificationStore = create<NotificationState>()(
  persist(
    (set) => ({
      permissionStatus: 'default',
      enabled: true,
      showPreview: false,  // default sicuro: allineato ad Android VISIBILITY_SECRET
      promptDismissed: false,
      setPermissionStatus: (permissionStatus) => set({ permissionStatus }),
      setEnabled: (enabled) => set({ enabled }),
      setShowPreview: (showPreview) => set({ showPreview }),
      setPromptDismissed: (promptDismissed) => set({ promptDismissed }),
    }),
    {
      name: 'nostr-notifications',
      // 'enabled', 'showPreview' e 'promptDismissed' vengono persistiti: permissionStatus
      // lo rileggiamo da Notification.permission ad ogni mount via useNotifications.
      // Senza persistere 'promptDismissed', il "Non ora" verrebbe dimenticato ad ogni reload
      // (permissionStatus torna 'default') e il banner riapparirebbe ogni volta.
      partialize: (state) => ({
        enabled: state.enabled,
        showPreview: state.showPreview,
        promptDismissed: state.promptDismissed,
      }),
    }
  )
)
