// src/store/notificationStore.ts
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type PermissionStatus = 'granted' | 'denied' | 'default' | 'unsupported'

interface NotificationState {
  permissionStatus: PermissionStatus
  enabled: boolean          // toggle manuale: anche se granted, l'utente può disabilitare
  showPreview: boolean      // Fix SEC-9: se false, nasconde il testo del messaggio nella notifica
  setPermissionStatus: (status: PermissionStatus) => void
  setEnabled: (enabled: boolean) => void
  setShowPreview: (show: boolean) => void
}

export const useNotificationStore = create<NotificationState>()(
  persist(
    (set) => ({
      permissionStatus: 'default',
      enabled: true,
      showPreview: false,  // default sicuro: allineato ad Android VISIBILITY_SECRET
      setPermissionStatus: (permissionStatus) => set({ permissionStatus }),
      setEnabled: (enabled) => set({ enabled }),
      setShowPreview: (showPreview) => set({ showPreview }),
    }),
    {
      name: 'nostr-notifications',
      // Solo 'enabled' e 'showPreview' vengono persistiti: permissionStatus lo
      // rileggiamo da Notification.permission ad ogni mount via useNotifications
      partialize: (state) => ({ enabled: state.enabled, showPreview: state.showPreview }),
    }
  )
)
