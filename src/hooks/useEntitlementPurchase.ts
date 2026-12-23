import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useAuthStore } from '../store/authStore'
import * as api from '../lib/nostr/entitlementClient'
import { createEntitlementPurchase } from '../lib/api/entitlementPurchase'
import { risolviMessaggio } from '../i18n/messaggio'
import { useTranslation } from '../i18n'

export function useEntitlementPurchase(service: 'calls' | 'inbox', onActivated?: () => void) {
  const publicKey = useAuthStore(s => s.publicKey)
  const loginMethod = useAuthStore(s => s.loginMethod)
  const authenticated = useAuthStore(s => s.isAuthenticated)
  const { t } = useTranslation()
  const activatedRef = useRef(onActivated)
  activatedRef.current = onActivated
  const controller = useMemo(() => createEntitlementPurchase({
    service, loginMethod, api,
    isCurrent: () => {
      const current = useAuthStore.getState()
      return current.publicKey === publicKey && current.loginMethod === loginMethod && current.isAuthenticated === authenticated
    },
    onActivated: () => activatedRef.current?.(),
  }), [service, publicKey, loginMethod, authenticated])
  useEffect(() => {
    controller.start()
    // Invalidate immediately, including a switch A → B → A before React paints.
    const unsubscribe = useAuthStore.subscribe(current => {
      if (current.publicKey !== publicKey || current.loginMethod !== loginMethod || current.isAuthenticated !== authenticated) controller.stop()
    })
    return () => { unsubscribe(); controller.stop() }
  }, [controller, publicKey, loginMethod, authenticated])
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  return { ...state, error: risolviMessaggio(state.error, t), buy: controller.buy }
}
