import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { StorageManager } from './StorageManager'
import { useAuthStore } from '../../store/authStore'
import { useUpgradeStore } from '../../store/upgradeStore'
import { fetchStorageUsage, type StorageUsage } from '../../lib/nostr/entitlementClient'
import { fetchBackupPointer } from '../../lib/backup/pointer'
import { fetchManifest } from '../../lib/drive/driveService'
import { totalBytes } from '../../lib/drive/manifest'
import { useTranslation, type TranslationKey, type TranslationVars } from '../../i18n'

/** La firma di `t()`: serve a passarla alle funzioni che non sono componenti. */
type Traduci = (key: TranslationKey, vars?: TranslationVars) => string

// Sezione "Spazio": lo storage Blossom come risorsa di primo piano (media +
// backup + drive). Barra utilizzo con RIPARTIZIONE (Drive/Backup/Altro) + piano
// + acquisto. Total da /api/blossom/usage; Drive dal manifest, Backup dal puntatore.

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function planLabel(tier: string, t: Traduci): string {
  if (tier === 'free') return t('settings.storage.plan.free')
  const m = /^(\d+)gb_(1m|1y)$/.exec(tier)
  if (!m) return tier
  return t(m[2] === '1y' ? 'settings.storage.plan.gbAnnual' : 'settings.storage.plan.gbMonthly', {
    gb: m[1],
  })
}

interface Breakdown {
  drive: number
  backup: number
  other: number
}

export function StorageSection() {
  const { t } = useTranslation()
  const { loginMethod, publicKey } = useAuthStore()
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [bd, setBd] = useState<Breakdown | null>(null)
  const [err, setErr] = useState(false)
  const [manage, setManage] = useState(false)

  function load() {
    setErr(false)
    Promise.all([
      fetchStorageUsage(loginMethod),
      fetchBackupPointer(publicKey, loginMethod).catch(() => null),
      fetchManifest().catch(() => null),
    ])
      .then(([u, bp, dm]) => {
        setUsage(u)
        const backup = bp?.size ?? 0
        const drive = dm ? totalBytes(dm.manifest) : 0
        setBd({ drive, backup, other: Math.max(0, u.usedBytes - backup - drive) })
      })
      .catch(() => setErr(true))
  }
  useEffect(() => {
    if (publicKey) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey])

  const quota = usage?.quotaBytes ?? 1
  const w = (n: number) => `${Math.min(100, (n / quota) * 100)}%`
  const near = usage ? usage.usedBytes / quota >= 0.8 : false

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <h3 className="flex items-center gap-2.5 mb-3">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300">
          <Icon name="image" className="w-4 h-4" />
        </span>
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{t('settings.storage.heading')}</span>
      </h3>

      {err ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('settings.storage.error')}</p>
      ) : !usage || !bd ? (
        <div className="flex justify-center py-4"><div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
      ) : (
        <div className="space-y-3">
          <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3">
            <div className="flex items-center justify-between text-sm mb-1.5">
              <span className="text-gray-700 dark:text-gray-300">{planLabel(usage.tier, t)}</span>
              <span className={`font-mono text-xs ${near ? 'text-amber-500' : 'text-gray-500 dark:text-gray-400'}`}>
                {fmtBytes(usage.usedBytes)} / {fmtBytes(usage.quotaBytes)}
              </span>
            </div>
            {/* barra ripartita */}
            <div className="h-2 rounded-full bg-gray-200 dark:bg-amoled-muted overflow-hidden flex">
              <div style={{ width: w(bd.drive) }} className="bg-gradient-to-br from-primary-light to-purple-500" />
              <div style={{ width: w(bd.backup) }} className="bg-sky-500" />
              <div style={{ width: w(bd.other) }} className="bg-gray-400 dark:bg-gray-500" />
            </div>
            {/* legenda */}
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px] text-gray-500 dark:text-gray-400">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-gradient-to-br from-primary-light to-purple-500" /> Drive {fmtBytes(bd.drive)}</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-sky-500" /> Backup {fmtBytes(bd.backup)}</span>
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-gray-400 dark:bg-gray-500" /> {t('settings.storage.legend.other')} {fmtBytes(bd.other)}</span>
            </div>
          </div>

          <button
            onClick={() => useUpgradeStore.getState().show(load)}
            className="w-full py-2 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
          >
            {t('settings.storage.upgrade')}
          </button>
          <button
            onClick={() => setManage(true)}
            className="w-full py-2 touch:min-h-11 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 text-sm font-medium hover:bg-gray-50 dark:hover:bg-amoled-elevated transition"
          >
            {t('settings.storage.free.title')}
          </button>
        </div>
      )}

      {manage && <StorageManager onClose={() => setManage(false)} onChanged={load} />}
    </div>
  )
}
