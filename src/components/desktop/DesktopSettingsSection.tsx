import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { SettingGroup, SettingRow, SettingSwitch } from '../settings/SettingControls'
import { getDesktopBridge, type DesktopKeychainStatus, type DesktopSettings } from '../../lib/desktop/bridge'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'

const AUTO_LOCK_OPTIONS = [0, 5, 15, 30] as const

export function DesktopSettingsSection({ section }: { section: 'security' | 'app' }) {
  const { t } = useTranslation()
  const bridge = getDesktopBridge()

  const [keyStatus, setKeyStatus] = useState<DesktopKeychainStatus | null>(null)
  const [settings, setSettings] = useState<DesktopSettings | null>(null)
  const [pinMode, setPinMode] = useState<'none' | 'enable' | 'change' | 'disable'>('none')
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [pinBusy, setPinBusy] = useState(false)
  const [pinMsg, setPinMsg] = useMessaggio()
  const [pinMsgIsError, setPinMsgIsError] = useState(false)

  const [backendInput, setBackendInput] = useState('')
  const [backendMsg, setBackendMsg] = useMessaggio()
  const [backendMsgIsError, setBackendMsgIsError] = useState(false)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateMsg, setUpdateMsg] = useMessaggio()
  const [updateUrl, setUpdateUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!bridge) return
    let active = true
    if (section === 'security') {
      void bridge.keychain.getStatus().then((st) => {
        if (active) setKeyStatus(st)
      }).catch(() => {})
    } else {
      void bridge.settings.get().then((s) => {
        if (!active) return
        setSettings(s)
        setBackendInput(s.backendOrigin)
      }).catch(() => {})
    }
    return () => { active = false }
  }, [bridge, section])

  if (!bridge) return null

  const refreshKeyStatus = async () => {
    const st = await bridge.keychain.getStatus().catch(() => null)
    if (st) setKeyStatus(st)
  }

  const closePinForm = () => {
    setPinMode('none')
    setCurrentPin('')
    setNewPin('')
    setConfirmPin('')
  }

  const handlePinSubmit = async () => {
    setPinMsg(null)
    setPinMsgIsError(false)
    if (pinMode === 'enable' || pinMode === 'change') {
      if (newPin.length < 4) {
        setPinMsgIsError(true)
        setPinMsg({ chiave: 'desktop.security.pinTooShort' })
        return
      }
      if (newPin !== confirmPin) {
        setPinMsgIsError(true)
        setPinMsg({ chiave: 'desktop.security.pinMismatch' })
        return
      }
    }
    setPinBusy(true)
    try {
      const mapPinError = (res: { error?: string; retryAfterSec?: number }) => {
        setPinMsgIsError(true)
        if (res.error === 'rate_limited') {
          setPinMsg({ chiave: 'desktop.lock.rateLimited', vars: { seconds: res.retryAfterSec ?? 30 } })
        } else if (res.error === 'wrong_pin') {
          setPinMsg({ chiave: 'desktop.lock.wrongPin' })
        } else {
          setPinMsg({ chiave: 'desktop.security.pinError' })
        }
      }
      if (pinMode === 'enable') {
        const res = await bridge.keychain.setPin(newPin)
        if (!res.ok) mapPinError(res)
        else {
          closePinForm()
          setPinMsgIsError(false)
          setPinMsg({ chiave: 'desktop.security.pinEnabledOk' })
          await refreshKeyStatus()
        }
      } else if (pinMode === 'change') {
        const res = await bridge.keychain.setPin(newPin, currentPin)
        if (!res.ok) mapPinError(res)
        else {
          closePinForm()
          setPinMsgIsError(false)
          setPinMsg({ chiave: 'desktop.security.pinChangedOk' })
          await refreshKeyStatus()
        }
      } else if (pinMode === 'disable') {
        const res = await bridge.keychain.removePin(currentPin)
        if (!res.ok) mapPinError(res)
        else {
          closePinForm()
          setPinMsgIsError(false)
          setPinMsg({ chiave: 'desktop.security.pinDisabledOk' })
          await refreshKeyStatus()
        }
      }
    } catch {
      setPinMsgIsError(true)
      setPinMsg({ chiave: 'desktop.security.pinError' })
    } finally {
      setPinBusy(false)
    }
  }

  const handleCheckUpdate = async () => {
    setUpdateBusy(true)
    setUpdateMsg(null)
    setUpdateUrl(null)
    try {
      const res = await bridge.updater.checkNow()
      if (res.error) {
        setUpdateMsg({ chiave: 'desktop.update.checkFailed' })
      } else if (res.available && res.latestVersion && res.releaseUrl) {
        setUpdateUrl(res.releaseUrl)
        setUpdateMsg({ chiave: 'desktop.update.available', vars: { version: res.latestVersion } })
      } else {
        setUpdateMsg({ chiave: 'desktop.update.upToDate', vars: { version: res.currentVersion } })
      }
    } catch {
      setUpdateMsg({ chiave: 'desktop.update.checkFailed' })
    } finally {
      setUpdateBusy(false)
    }
  }

  const handleSaveBackend = async (next: string) => {
    setBackendMsg(null)
    setBackendMsgIsError(false)
    try {
      const res = await bridge.settings.setBackendOrigin(next)
      if (!res.ok) {
        setBackendMsgIsError(true)
        setBackendMsg({ chiave: 'desktop.backend.invalid' })
        return
      }
      setSettings((prev) => (prev ? { ...prev, backendOrigin: res.backendOrigin } : prev))
      setBackendInput(res.backendOrigin)
      setBackendMsg({ chiave: 'desktop.backend.saved' })
    } catch {
      setBackendMsgIsError(true)
      setBackendMsg({ chiave: 'desktop.backend.invalid' })
    }
  }

  if (section === 'security') {
    return (
      <div className="border-t border-gray-100 dark:border-amoled-border pt-5 space-y-3">
        <SettingGroup title={t('desktop.security.title')}>
          <SettingRow
            title={t('desktop.security.keychainTitle')}
            description={
              keyStatus?.available
                ? t('desktop.security.keychainReady', { backend: keyStatus.backend })
                : t('desktop.security.keychainUnavailable')
            }
          />
          {keyStatus?.pinEnabled ? (
            <>
              <SettingRow
                title={t('desktop.security.pinTitle')}
                description={t('desktop.security.pinActive')}
                control={
                  <div className="flex flex-wrap justify-end items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void bridge.keychain.lockNow().catch(() => {})}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-primary text-white hover:bg-primary-light transition-colors"
                    >
                      {t('desktop.security.lockNow')}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPinMsg(null); setPinMode('change') }}
                      className="px-2.5 py-1.5 rounded-lg text-xs border border-gray-200 dark:border-amoled-border text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated"
                    >
                      {t('desktop.security.changePin')}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPinMsg(null); setPinMode('disable') }}
                      className="px-2.5 py-1.5 rounded-lg text-xs border border-red-200 dark:border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                    >
                      {t('desktop.security.disablePin')}
                    </button>
                  </div>
                }
              />
              <SettingRow
                title={t('desktop.security.autoLockTitle')}
                description={t('desktop.security.autoLockDesc')}
                control={
                  <select
                    aria-label={t('desktop.security.autoLockTitle')}
                    value={keyStatus.autoLockMinutes}
                    onChange={(e) => {
                      const mins = Number(e.target.value)
                      void bridge.keychain.setAutoLockMinutes(mins).then(() => refreshKeyStatus()).catch(() => {})
                    }}
                    className="rounded-lg border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 text-xs px-2 py-1.5"
                  >
                    {AUTO_LOCK_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m === 0 ? t('desktop.security.autoLockOff') : t('desktop.security.autoLockMinutes', { minutes: m })}
                      </option>
                    ))}
                  </select>
                }
              />
            </>
          ) : (
            <SettingRow
              title={t('desktop.security.pinTitle')}
              description={t('desktop.security.pinInactive')}
              control={
                <button
                  type="button"
                  onClick={() => { setPinMsg(null); setPinMode('enable') }}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg hover:brightness-110 transition"
                >
                  {t('desktop.security.enablePin')}
                </button>
              }
            />
          )}
        </SettingGroup>

        {pinMode !== 'none' && (
          <form
            onSubmit={(e) => { e.preventDefault(); void handlePinSubmit() }}
            className="rounded-xl border border-gray-200 dark:border-amoled-border bg-gray-50 dark:bg-amoled-elevated p-3.5 space-y-2.5"
          >
            {(pinMode === 'change' || pinMode === 'disable') && (
              <input
                type="password"
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value)}
                placeholder={t('desktop.security.currentPinPlaceholder')}
                aria-label={t('desktop.security.currentPinPlaceholder')}
                autoComplete="off"
                className="w-full rounded-lg border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
              />
            )}
            {(pinMode === 'enable' || pinMode === 'change') && (
              <>
                <input
                  type="password"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder={t('desktop.security.newPinPlaceholder')}
                  aria-label={t('desktop.security.newPinPlaceholder')}
                  autoComplete="off"
                  className="w-full rounded-lg border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
                />
                <input
                  type="password"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder={t('desktop.security.confirmPinPlaceholder')}
                  aria-label={t('desktop.security.confirmPinPlaceholder')}
                  autoComplete="off"
                  className="w-full rounded-lg border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
                />
              </>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={pinBusy}
                className="flex-1 py-1.5 rounded-lg bg-primary text-white text-xs font-medium hover:bg-primary-light disabled:opacity-50"
              >
                {t('desktop.common.confirm')}
              </button>
              <button
                type="button"
                disabled={pinBusy}
                onClick={closePinForm}
                className="flex-1 py-1.5 rounded-lg border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-300 text-xs hover:bg-gray-100 dark:hover:bg-amoled-surface"
              >
                {t('desktop.common.cancel')}
              </button>
            </div>
          </form>
        )}

        {pinMsg && (
          <p
            role={pinMsgIsError ? 'alert' : 'status'}
            className={`text-xs px-1 ${pinMsgIsError ? 'text-red-600 dark:text-red-400' : 'text-gray-600 dark:text-gray-400'}`}
          >
            {pinMsg}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5 space-y-4">
      <SettingGroup title={t('desktop.app.title')}>
        <SettingRow
          title={t('desktop.app.autoLaunchTitle')}
          description={t('desktop.app.autoLaunchDesc')}
          control={
            <SettingSwitch
              label={t('desktop.app.autoLaunchTitle')}
              checked={settings?.autoLaunch ?? false}
              onChange={(v) => {
                void bridge.settings.setAutoLaunch(v).then((res) => {
                  setSettings((prev) => (prev ? { ...prev, autoLaunch: res.enabled } : prev))
                }).catch(() => {})
              }}
            />
          }
        />
        <SettingRow
          title={t('desktop.app.trayTitle')}
          description={t('desktop.app.trayDesc')}
          control={
            <SettingSwitch
              label={t('desktop.app.trayTitle')}
              checked={settings?.minimizeToTray ?? true}
              onChange={(v) => {
                void bridge.settings.setMinimizeToTray(v).then(() => {
                  setSettings((prev) => (prev ? { ...prev, minimizeToTray: v } : prev))
                }).catch(() => {})
              }}
            />
          }
        />
        <SettingRow
          title={t('desktop.update.checkTitle')}
          description={t('desktop.update.checkDesc', { version: bridge.version })}
          control={
            <SettingSwitch
              label={t('desktop.update.checkTitle')}
              checked={settings?.checkUpdates ?? true}
              onChange={(v) => {
                void bridge.settings.setCheckUpdates(v).then(() => {
                  setSettings((prev) => (prev ? { ...prev, checkUpdates: v } : prev))
                }).catch(() => {})
              }}
            />
          }
        />
        <div className="px-3.5 py-2.5 flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={updateBusy}
            onClick={() => void handleCheckUpdate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-amoled-border text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50"
          >
            <Icon name="refresh" className="w-3.5 h-3.5" />
            {updateBusy ? t('desktop.update.checking') : t('desktop.update.checkNow')}
          </button>
          {updateMsg && (
            <span className="text-xs text-gray-500 dark:text-gray-400">{updateMsg}</span>
          )}
          {updateUrl && (
            <button
              type="button"
              onClick={() => void bridge.updater.openDownload(updateUrl)}
              className="px-2.5 py-1 rounded-lg bg-primary text-white text-xs font-medium hover:bg-primary-light"
            >
              {t('desktop.update.download')}
            </button>
          )}
        </div>
      </SettingGroup>

      <div className="space-y-2">
        <label htmlFor="desktop-backend-origin" className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 block">
          {t('desktop.backend.title')}
        </label>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t('desktop.backend.desc')}
        </p>
        <input
          id="desktop-backend-origin"
          type="url"
          value={backendInput}
          onChange={(e) => setBackendInput(e.target.value)}
          placeholder="https://flectos.com"
          className="w-full rounded-xl border border-gray-200 dark:border-amoled-border px-3 py-2 text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleSaveBackend(backendInput.trim())}
            className="flex-1 py-1.5 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
          >
            {t('desktop.common.save')}
          </button>
          <button
            type="button"
            onClick={() => void handleSaveBackend('https://flectos.com')}
            className="flex-1 py-1.5 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors"
          >
            {t('desktop.common.reset')}
          </button>
        </div>
        {backendMsg && (
          <p
            role={backendMsgIsError ? 'alert' : 'status'}
            className={`text-xs ${backendMsgIsError ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {backendMsg}
          </p>
        )}
      </div>
    </div>
  )
}
