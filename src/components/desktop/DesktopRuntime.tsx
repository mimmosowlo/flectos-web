import { useEffect, useState, useRef } from 'react'
import { getDesktopBridge } from '../../lib/desktop/bridge'
import { useAuthStore } from '../../store/authStore'
import { useChatStore } from '../../store/chatStore'
import { useDesktopLockStore } from '../../store/desktopLockStore'
import { useGroupStore } from '../../store/groupStore'
import { useLocaleStore } from '../../store/localeStore'
import { useThemeStore } from '../../store/themeStore'
import { useTranslation } from '../../i18n'
import { DesktopLockScreen } from './DesktopLockScreen'
import { DesktopTitlebar } from './DesktopTitlebar'
import { DesktopUpdateBanner, type DesktopUpdateInfo } from './DesktopUpdateBanner'

export function DesktopRuntime() {
  const { t } = useTranslation()
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const needsPrivateKey = useAuthStore((s) => s.needsPrivateKey)
  const publicKey = useAuthStore((s) => s.publicKey)
  const restorePrivateKey = useAuthStore((s) => s.restorePrivateKey)
  const conversations = useChatStore((s) => s.conversations)
  const groups = useGroupStore((s) => s.groups)
  const locale = useLocaleStore((s) => s.locale)
  const theme = useThemeStore((s) => s.theme)
  const isManualTheme = useThemeStore((s) => s.isManual)
  const bridge = getDesktopBridge()
  const hasCustomTitlebar = Boolean(bridge?.hasCustomTitlebar)

  const phase = useDesktopLockStore((s) => s.phase)
  const setPhase = useDesktopLockStore((s) => s.setPhase)
  const locked = phase === 'locked'
  const statusReady = phase === 'locked' || phase === 'unlocked'
  const [autoUnlocking, setAutoUnlocking] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null)
  const attemptedForRef = useRef<string>('')

  useEffect(() => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    let active = true
    void bridge.keychain
      .getStatus()
      .then((status) => {
        if (!active) return
        if (status.locked) {
          attemptedForRef.current = ''
          setPhase('locked')
          void useAuthStore.getState().suspendKeyForLock()
        } else {
          setPhase('unlocked')
        }
      })
      .catch(() => {
        if (active) setPhase('unlocked')
      })

    const offLock = bridge.keychain.onLockStateChanged((state) => {
      if (state.locked) {
        attemptedForRef.current = ''
        setPhase('locked')
        void useAuthStore.getState().suspendKeyForLock()
      } else {
        setPhase('unlocked')
      }
    })
    const offUpdate = bridge.updater.onUpdateAvailable((info) => {
      setUpdateInfo(info)
    })
    return () => {
      active = false
      offLock()
      offUpdate()
    }
  }, [setPhase])

  // Reset attempt marker on logout or identity change.
  useEffect(() => {
    if (!isAuthenticated || !publicKey) attemptedForRef.current = ''
  }, [isAuthenticated, publicKey])

  // Auto-unlock from OS keychain when authenticated and not PIN-locked.
  useEffect(() => {
    const bridge = getDesktopBridge()
    if (!bridge || !statusReady || locked || !isAuthenticated || !needsPrivateKey || !publicKey) {
      setAutoUnlocking(false)
      return
    }
    if (attemptedForRef.current === publicKey) return
    attemptedForRef.current = publicKey
    let active = true
    setAutoUnlocking(true)
    void bridge.keychain
      .unlockKey(publicKey)
      .then((privkey) => {
        if (!active || !privkey) return
        return restorePrivateKey(privkey)
      })
      .catch(() => {})
      .finally(() => {
        if (active) setAutoUnlocking(false)
      })
    return () => { active = false }
  }, [statusReady, locked, isAuthenticated, needsPrivateKey, publicKey, restorePrivateKey])

  // Keep OS tray menu language synchronized with the app locale.
  useEffect(() => {
    const b = getDesktopBridge()
    if (!b) return
    void b.setLocale(locale).catch(() => {})
  }, [locale])

  // Keep native Electron window background / titlebar overlay synchronized with app theme.
  useEffect(() => {
    const b = getDesktopBridge()
    if (!b?.setTheme) return
    void b.setTheme(isManualTheme ? theme : 'system').catch(() => {})
  }, [theme, isManualTheme])

  // Expose custom titlebar inset to #root and fixed banners on macOS/Windows.
  useEffect(() => {
    if (!hasCustomTitlebar || typeof document === 'undefined') return
    document.documentElement.dataset.desktopTitlebar = '1'
    return () => {
      delete document.documentElement.dataset.desktopTitlebar
    }
  }, [hasCustomTitlebar])

  // Keep OS badge synchronized with unread chats + groups (hidden when locked or logged out).
  useEffect(() => {
    const bridge = getDesktopBridge()
    if (!bridge) return
    const total =
      !isAuthenticated || !statusReady || locked
        ? 0
        : conversations.reduce((n, c) => n + Math.max(0, c.unreadCount), 0) +
          groups.reduce((n, g) => n + Math.max(0, g.unreadCount), 0)
    void bridge.setBadgeCount(total).catch(() => {})
  }, [isAuthenticated, statusReady, locked, locale, conversations, groups])

  return (
    <>
      {hasCustomTitlebar && bridge && <DesktopTitlebar platform={bridge.platform} />}
      {updateInfo && !locked && (
        <DesktopUpdateBanner info={updateInfo} onDismiss={() => setUpdateInfo(null)} />
      )}
      {autoUnlocking && !locked && (
        <div role="status" className="fixed inset-0 desktop-below-titlebar z-[90] flex items-center justify-center bg-gray-50/90 dark:bg-amoled-bg/90 backdrop-blur-sm">
          <div className="w-8 h-8 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
          <span className="sr-only">{t('ui.loading')}</span>
        </div>
      )}
      {locked && <DesktopLockScreen onUnlocked={() => setPhase('unlocked')} />}
    </>
  )
}
