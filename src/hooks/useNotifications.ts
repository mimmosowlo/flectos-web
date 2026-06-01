// src/hooks/useNotifications.ts
import { useEffect, useCallback } from 'react'
import { requestNotificationPermission, canNotify as checkCanNotify } from '../lib/notifications/notificationManager'
import { useNotificationStore } from '../store/notificationStore'

export function useNotifications() {
  const { permissionStatus, setPermissionStatus } = useNotificationStore()

  // Sincronizza lo stato reale del browser ad ogni mount
  useEffect(() => {
    if (!('Notification' in window)) {
      setPermissionStatus('unsupported')
      return
    }
    setPermissionStatus(Notification.permission as 'granted' | 'denied' | 'default')
  }, [setPermissionStatus])

  const requestPermission = useCallback(async (): Promise<boolean> => {
    const granted = await requestNotificationPermission()
    setPermissionStatus(granted ? 'granted' : 'denied')
    return granted
  }, [setPermissionStatus])

  return {
    permissionStatus,
    canNotify: checkCanNotify(),
    requestPermission,
  }
}
