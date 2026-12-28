import { useState, useEffect, useCallback, type ReactNode } from 'react'
import { Icon } from '../ui/Icon'
import { SettingRow, SettingSwitch } from './SettingControls'
import { useAuthStore } from '../../store/authStore'
import { useBackupStore } from '../../store/backupStore'
import { driveKeyAvailable } from '../../lib/drive/driveDbKey'
import { doBackup, doRestore } from '../../lib/backup/backupService'
import { fetchBackupPointer } from '../../lib/backup/pointer'
import { useUpgradeStore } from '../../store/upgradeStore'
import { useTranslation, type TranslationKey, type TranslationVars } from '../../i18n'
import { risolviMessaggio, type Messaggio } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'

/** La firma di `t()`: serve a passarla alle funzioni che non sono componenti. */
type Traduci = (key: TranslationKey, vars?: TranslationVars) => string

/** Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`). */
function Bold({ children }: { children: ReactNode }) {
  return <b>{children}</b>
}

// Sezione "Backup & Sync" delle Impostazioni (Fase 2 + interop web↔Android).
// Backup cifrato client-side su Blossom + puntatore NIP-78, in formato CANONICO
// v2 e con la chiave canonica del Drive (escrow-first): la stessa chiave per
// tutti i metodi di login e su entrambe le piattaforme. Disponibile anche con
// signer esterno, perché la chiave è nell'escrow, non più per-device.

function timeAgo(sec: number, t: Traduci): string {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - sec)
  if (d < 60) return t('settings.backup.ago.now')
  if (d < 3600) return t('settings.backup.ago.minutes', { count: Math.floor(d / 60) })
  if (d < 86400) return t('settings.backup.ago.hours', { count: Math.floor(d / 3600) })
  return t('settings.backup.ago.days', { count: Math.floor(d / 86400) })
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

type Note = { tone: 'ok' | 'warn' | 'err'; messaggio: Messaggio }

export function BackupSection() {
  const { t } = useTranslation()
  const { publicKey, loginMethod } = useAuthStore()
  const autoEnabled = useBackupStore((s) => s.autoEnabled)
  const setAutoEnabled = useBackupStore((s) => s.setAutoEnabled)
  const lastBackupAt = useBackupStore((s) => s.byPubkey[publicKey]?.lastBackupAt ?? 0)

  const [busy, setBusy] = useState<null | 'backup' | 'restore'>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [quotaFull, setQuotaFull] = useState(false)
  const [needsReload, setNeedsReload] = useState(false)
  // createdAt del puntatore di backup in CLOUD (kind:30078). A differenza di
  // lastBackupAt (store locale, solo i backup fatti su QUESTO device), riflette
  // l'ultimo backup fatto da qualunque device, incluso Android. null = non
  // ancora risolto/assente. Così "Ultimo backup" mostra lo stato reale cross-device.
  const [cloudBackupAt, setCloudBackupAt] = useState<number | null>(null)

  // Con la chiave canonica del Drive (escrow) il backup funziona anche con
  // signer esterno: la chiave non è più per-device ma condivisa nell'escrow.
  const available = driveKeyAvailable()

  const refreshCloud = useCallback(() => {
    if (!publicKey) return
    fetchBackupPointer(publicKey, loginMethod)
      .then((p) => setCloudBackupAt(p?.createdAt ?? null))
      .catch(() => { /* offline/relay giù: teniamo l'ultimo valore noto */ })
  }, [publicKey, loginMethod])

  useEffect(() => { refreshCloud() }, [refreshCloud])

  // Il più recente tra il backup locale e quello in cloud: è ciò che l'utente
  // può davvero ripristinare qui, a prescindere da dove è stato creato.
  const effectiveLastBackupAt = Math.max(lastBackupAt, cloudBackupAt ?? 0)

  async function onBackup() {
    setBusy('backup')
    setNote(null)
    setQuotaFull(false)
    try {
      const { size } = await doBackup()
      useBackupStore.getState().markBackupDone(publicKey, Math.floor(Date.now() / 1000))
      refreshCloud()
      setNote({ tone: 'ok', messaggio: { chiave: 'settings.backup.done', vars: { size: fmtBytes(size) } } })
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (m.includes('402')) {
        setQuotaFull(true)
        setNote({ tone: 'warn', messaggio: { chiave: 'settings.backup.quotaFull' } })
      } else {
        setNote({ tone: 'err', messaggio: { chiave: 'settings.backup.failed' } })
      }
    } finally {
      setBusy(null)
    }
  }

  async function onRestore() {
    setBusy('restore')
    setNote(null)
    setNeedsReload(false)
    try {
      const r = await doRestore()
      if (r.restored) {
        const c = r.counts!
        setNote({
          tone: 'ok',
          messaggio: { chiave: 'settings.backup.restored', vars: { messages: c.messages, groups: c.groups } },
        })
        setNeedsReload(true)
      } else if (r.reason === 'no_backup') {
        setNote({ tone: 'warn', messaggio: { chiave: 'settings.backup.noBackup' } })
      } else if (r.reason === 'unsupported_version') {
        setNote({ tone: 'warn', messaggio: { chiave: 'settings.backup.newerVersion' } })
      } else if (r.reason === 'foreign_legacy') {
        setNote({ tone: 'warn', messaggio: { chiave: 'settings.backup.legacy' } })
      } else if (r.reason === 'pubkey_mismatch') {
        setNote({ tone: 'err', messaggio: { chiave: 'settings.backup.otherIdentity' } })
      } else if (r.reason === 'decrypt_failed') {
        setNote({ tone: 'err', messaggio: { chiave: 'settings.backup.undecryptable' } })
      } else {
        setNote({ tone: 'err', messaggio: { chiave: 'settings.backup.restoreFailed' } })
      }
    } catch {
      setNote({ tone: 'err', messaggio: { chiave: 'settings.backup.restoreFailed' } })
    } finally {
      setBusy(null)
    }
  }

  const noteClass =
    note?.tone === 'ok'
      ? 'text-primary dark:text-purple-300'
      : note?.tone === 'warn'
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-red-500 dark:text-red-400'

  return (
    <div className="border-t border-gray-100 dark:border-amoled-border pt-5">
      <h3 className="flex items-center gap-2.5 mb-3">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-[#f3eeff] dark:bg-purple-500/10 text-primary dark:text-purple-300">
          <Icon name="shield" className="w-4 h-4" />
        </span>
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{t('settings.backup.heading')}</span>
      </h3>

      {!available ? (
        <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('settings.backup.unavailable.title')}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 leading-relaxed">
            {t('settings.backup.unavailable.body')}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 flex items-center justify-between">
            <span className="text-sm text-gray-700 dark:text-gray-300">{t('settings.backup.lastTitle')}</span>
            <span className="text-sm text-gray-800 dark:text-gray-200 font-medium">
              {effectiveLastBackupAt ? timeAgo(effectiveLastBackupAt, t) : t('settings.backup.never')}
            </span>
          </div>

          <div className="flex gap-2">
            <button
              onClick={onBackup}
              disabled={busy !== null}
              className="flex-1 py-2 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
            >
              {busy === 'backup' ? t('settings.backup.running') : effectiveLastBackupAt ? t('settings.backup.now') : t('settings.backup.first')}
            </button>
            <button
              onClick={onRestore}
              disabled={busy !== null}
              className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors disabled:opacity-60 flex items-center justify-center gap-1.5"
            >
              <Icon name="download" className="w-4 h-4" />
              {busy === 'restore' ? t('settings.backup.restoring') : t('settings.backup.restore')}
            </button>
          </div>

          {note && <p className={`text-xs ${noteClass}`}>{risolviMessaggio(note.messaggio, t)}</p>}

          {needsReload && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2 touch:min-h-11 rounded-xl border border-primary/40 text-primary dark:text-purple-300 hover:bg-[#f3eeff] dark:hover:bg-purple-500/10 text-sm font-medium transition-colors"
            >
              {t('ui.update.reload')}
            </button>
          )}

          {quotaFull && (
            <button
              onClick={() => useUpgradeStore.getState().show(() => { setQuotaFull(false); void onBackup() })}
              className="w-full py-2 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              {t('settings.storage.upgrade')}
            </button>
          )}

          <SettingRow
            title={t('settings.backup.auto.title')}
            description={t('settings.backup.auto.subtitle')}
            control={
              <SettingSwitch
                label={t('settings.backup.auto.title')}
                checked={autoEnabled}
                onChange={setAutoEnabled}
              />
            }
          />

          <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-relaxed">
            <Trans k="settings.backup.note" code={Bold} />
          </p>
        </div>
      )}
    </div>
  )
}
