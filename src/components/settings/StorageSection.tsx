import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useUpgradeStore } from '../../store/upgradeStore'
import { fetchStorageUsage, type StorageUsage } from '../../lib/nostr/entitlementClient'

// Sezione "Spazio" delle Impostazioni: lo storage Blossom come risorsa di primo
// piano (media + backup). Barra utilizzo + piano + CTA acquisto. Fonte: /api/blossom/usage.

function fmtBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(0, Math.round(n / 1024))} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

// tier -> etichetta piano leggibile.
function planLabel(tier: string): string {
  if (tier === 'free') return 'Piano gratuito'
  const m = /^(\d+)gb_(1m|1y)$/.exec(tier)
  if (m) return `${m[1]} GB · ${m[2] === '1y' ? 'annuale' : 'mensile'}`
  return tier
}

export function StorageSection() {
  const { loginMethod, publicKey } = useAuthStore()
  const [usage, setUsage] = useState<StorageUsage | null>(null)
  const [err, setErr] = useState(false)

  function load() {
    setErr(false)
    fetchStorageUsage(loginMethod).then(setUsage).catch(() => setErr(true))
  }
  useEffect(() => {
    if (publicKey) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicKey])

  const pct = usage && usage.quotaBytes > 0 ? Math.min(100, Math.round((usage.usedBytes / usage.quotaBytes) * 100)) : 0
  const near = pct >= 80

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <h3 className="flex items-center gap-2.5 mb-3">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300">
          <Icon name="image" className="w-4 h-4" />
        </span>
        <span className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">Spazio</span>
      </h3>

      {err ? (
        <p className="text-xs text-gray-400 dark:text-gray-600">Impossibile leggere l’uso dello spazio.</p>
      ) : !usage ? (
        <div className="flex justify-center py-4"><div className="w-5 h-5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
      ) : (
        <div className="space-y-3">
          <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3">
            <div className="flex items-center justify-between text-sm mb-1.5">
              <span className="text-gray-700 dark:text-gray-300">{planLabel(usage.tier)}</span>
              <span className="text-gray-500 dark:text-gray-500 font-mono text-xs">
                {fmtBytes(usage.usedBytes)} / {fmtBytes(usage.quotaBytes)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-gray-200 dark:bg-amoled-muted overflow-hidden">
              <div
                className={`h-full rounded-full ${near ? 'bg-amber-500' : 'bg-gradient-to-br from-primary-light to-purple-500'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-600 mt-2">
              Spazio cifrato condiviso da allegati e backup. Il server vede solo dati illeggibili.
            </p>
          </div>

          <button
            onClick={() => useUpgradeStore.getState().show(load)}
            className="w-full py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
          >
            Aumenta lo spazio
          </button>
        </div>
      )}
    </div>
  )
}
