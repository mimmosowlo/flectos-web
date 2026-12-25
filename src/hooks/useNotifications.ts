// src/hooks/useNotifications.ts
import { useEffect, useCallback } from 'react'
import { requestNotificationPermission, canNotify as checkCanNotify } from '../lib/notifications/notificationManager'
import { useNotificationStore } from '../store/notificationStore'
import { isDesktop } from '../lib/desktop/bridge'

export function useNotifications() {
  const { permissionStatus, setPermissionStatus } = useNotificationStore()

  // Sincronizza lo stato reale del browser ad ogni mount
  useEffect(() => {
    if (isDesktop()) {
      setPermissionStatus('granted')
      return
    }
    if (!('Notification' in window)) {
      setPermissionStatus('unsupported')
      return
    }
    setPermissionStatus(Notification.permission as 'granted' | 'denied' | 'default')
  }, [setPermissionStatus])

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (isDesktop()) {
      setPermissionStatus('granted')
      return true
    }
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
