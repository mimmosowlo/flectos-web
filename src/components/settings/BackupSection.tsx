import { useState } from 'react'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useBackupStore } from '../../store/backupStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { getDbKey } from '../../lib/crypto/keys'
import { doBackup, doRestore } from '../../lib/backup/backupService'
import { BlossomUpgradeModal } from '../blossom/BlossomUpgradeModal'

// Sezione "Backup & Sync" delle Impostazioni (Fase 2). Backup cifrato client-side
// su Blossom + puntatore NIP-78. Gate ai login seed-derived: con signer esterno la
// DB-key è per-device, quindi il backup non sarebbe ripristinabile altrove.

function timeAgo(sec: number): string {
  const d = Math.max(0, Math.floor(Date.now() / 1000) - sec)
  if (d < 60) return 'poco fa'
  if (d < 3600) return `${Math.floor(d / 60)} min fa`
  if (d < 86400) return `${Math.floor(d / 3600)} h fa`
  return `${Math.floor(d / 86400)} g fa`
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

type Note = { tone: 'ok' | 'warn' | 'err'; text: string }

export function BackupSection() {
  const { publicKey, loginMethod } = useAuthStore()
  const autoEnabled = useBackupStore((s) => s.autoEnabled)
  const setAutoEnabled = useBackupStore((s) => s.setAutoEnabled)
  const lastBackupAt = useBackupStore((s) => s.byPubkey[publicKey]?.lastBackupAt ?? 0)

  const [busy, setBusy] = useState<null | 'backup' | 'restore'>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [quotaFull, setQuotaFull] = useState(false)
  const [showUpgrade, setShowUpgrade] = useState(false)

  const available = !isRemoteLogin(loginMethod) && getDbKey() !== null

  async function onBackup() {
    setBusy('backup')
    setNote(null)
    setQuotaFull(false)
    try {
      const { size } = await doBackup()
      useBackupStore.getState().markBackupDone(publicKey, Math.floor(Date.now() / 1000))
      setNote({ tone: 'ok', text: `Backup completato · ${fmtBytes(size)}` })
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (m.includes('402')) {
        setQuotaFull(true)
        setNote({ tone: 'warn', text: 'Spazio esaurito: il backup supera il piano gratuito (20 MB).' })
      } else {
        setNote({ tone: 'err', text: 'Backup non riuscito. Riprova tra poco.' })
      }
    } finally {
      setBusy(null)
    }
  }

  async function onRestore() {
    setBusy('restore')
    setNote(null)
    try {
      const r = await doRestore()
      if (r.restored) {
        const c = r.counts!
        setNote({ tone: 'ok', text: `Ripristinati ${c.messages} messaggi e ${c.groups} gruppi.` })
      } else if (r.reason === 'no_backup') {
        setNote({ tone: 'warn', text: 'Nessun backup trovato per questa identità.' })
      } else if (r.reason === 'decrypt_failed') {
        setNote({ tone: 'err', text: 'Backup non decifrabile: serve la stessa chiave (stesso nsec) con cui è stato creato.' })
      } else {
        setNote({ tone: 'err', text: 'Ripristino non riuscito. Riprova tra poco.' })
      }
    } catch {
      setNote({ tone: 'err', text: 'Ripristino non riuscito. Riprova tra poco.' })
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
        <span className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">Backup &amp; Sync</span>
      </h3>

      {!available ? (
        <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3">
          <p className="text-sm text-gray-600 dark:text-gray-400">Non disponibile con signer esterno</p>
          <p className="text-xs text-gray-400 dark:text-gray-600 mt-1 leading-relaxed">
            Con login NIP-07/NIP-46 la chiave di cifratura è locale al dispositivo, quindi il backup non sarebbe ripristinabile altrove. Usa un login con nsec per abilitarlo.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bg-gray-50 dark:bg-amoled-elevated rounded-xl p-3 flex items-center justify-between">
            <span className="text-sm text-gray-700 dark:text-gray-300">Ultimo backup</span>
            <span className="text-sm text-gray-800 dark:text-gray-200 font-medium">
              {lastBackupAt ? timeAgo(lastBackupAt) : 'mai'}
            </span>
          </div>

          <div className="flex gap-2">
            <button
              onClick={onBackup}
              disabled={busy !== null}
              className="flex-1 py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition disabled:opacity-60"
            >
              {busy === 'backup' ? 'Backup in corso…' : lastBackupAt ? 'Fai backup ora' : 'Crea il primo backup'}
            </button>
            <button
              onClick={onRestore}
              disabled={busy !== null}
              className="flex-1 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated text-sm transition-colors disabled:opacity-60 flex items-center justify-center gap-1.5"
            >
              <Icon name="download" className="w-4 h-4" />
              {busy === 'restore' ? 'Ripristino…' : 'Ripristina'}
            </button>
          </div>

          {note && <p className={`text-xs ${noteClass}`}>{note.text}</p>}

          {quotaFull && (
            <button
              onClick={() => setShowUpgrade(true)}
              className="w-full py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 transition"
            >
              Aumenta lo spazio
            </button>
          )}

          {showUpgrade && (
            <BlossomUpgradeModal
              onClose={() => setShowUpgrade(false)}
              onActivated={() => {
                setShowUpgrade(false)
                setQuotaFull(false)
                void onBackup() // riprova il backup con la nuova quota
              }}
            />
          )}

          <label className="flex items-center justify-between cursor-pointer select-none gap-4 pt-1">
            <div className="min-w-0">
              <span className="text-sm text-gray-700 dark:text-gray-300">Backup automatico</span>
              <p className="text-xs text-gray-400 dark:text-gray-600 mt-0.5">Ogni ~6 ore, se ci sono nuove conversazioni</p>
            </div>
            <div
              onClick={() => setAutoEnabled(!autoEnabled)}
              className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
                autoEnabled ? 'bg-gradient-to-br from-primary-light to-purple-500' : 'bg-gray-300 dark:bg-gray-600'
              }`}
            >
              <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${autoEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </div>
          </label>

          <p className="text-[11px] text-gray-400 dark:text-gray-600 leading-relaxed">
            Il backup è cifrato sul tuo dispositivo: il server vede solo dati illeggibili. Per ripristinarlo su un altro device usa la <b>stessa chiave</b> (stesso nsec).
          </p>

          {/* Accesso proattivo all'acquisto spazio (non solo dal 402). */}
          <button
            onClick={() => setShowUpgrade(true)}
            className="text-xs text-primary dark:text-purple-300 hover:underline"
          >
            Serve più spazio? Aumenta lo spazio →
          </button>
        </div>
      )}
    </div>
  )
}
