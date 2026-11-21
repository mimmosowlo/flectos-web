import { useEffect, useState, type ReactNode } from 'react'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useDriveStore } from '../../store/driveStore'
import { listBlobsBlossom, deleteBlobBlossom, type BlossomBlob } from '../../lib/nostr/blossom'
import { fetchBackupPointer } from '../../lib/backup/pointer'
import { useTranslation, type TranslationKey, type TranslationVars } from '../../i18n'
import { Trans } from '../../i18n/Trans'

/** La firma di `t()`: serve a passarla alle funzioni che non sono componenti. */
type Traduci = (key: TranslationKey, vars?: TranslationVars) => string

/** Come disegnare i tratti marcati `[[...]]` di `Trans` (vedi `i18n/Trans.tsx`). */
function Bold({ children }: { children: ReactNode }) {
  return <b>{children}</b>
}

// "Libera spazio": elenca i blob posseduti (owner-only) e permette di eliminarli.
// Serve per recuperare quota da blob orfani (es. file di un Drive la cui chiave è
// andata persa). Backup e indice Drive correnti sono PROTETTI (non selezionabili).
// I blob "File/allegato" (octet-stream) sono chunk del Drive O media inviati in
// chat: indistinguibili → l'utente sceglie in base a dimensione/data.

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function typeLabel(type: string, t: Traduci): string {
  if (type === 'application/vnd.flectos.backup') return t('settings.storage.type.backup')
  if (type === 'application/vnd.flectos.drive-manifest') return t('settings.storage.type.driveIndex')
  if (type === 'application/vnd.flectos.drive-share') return t('settings.storage.type.share')
  return t('settings.storage.type.file')
}

export function StorageManager({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const { t, locale } = useTranslation()
  const { publicKey, loginMethod } = useAuthStore()
  const server = useSettingsStore((s) => s.blossomServer)
  const [blobs, setBlobs] = useState<BlossomBlob[] | null>(null)
  const [prot, setProt] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [err, setErr] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sort, setSort] = useState<'size' | 'date'>('size')

  function load() {
    if (!publicKey) return
    setErr(false)
    setBlobs(null)
    setSel(new Set())
    Promise.all([
      listBlobsBlossom(server, publicKey, loginMethod),
      fetchBackupPointer(publicKey, loginMethod).catch(() => null),
    ])
      .then(([list, bp]) => {
        const p = new Set<string>()
        if (bp?.sha256) p.add(bp.sha256) // backup corrente
        const driveSha = useDriveStore.getState().manifestSha
        if (driveSha) p.add(driveSha) // indice Drive corrente
        setProt(p)
        setBlobs(list)
      })
      .catch(() => setErr(true))
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(sha: string) {
    setSel((s) => { const n = new Set(s); if (n.has(sha)) n.delete(sha); else n.add(sha); return n })
  }

  const selectedSize = blobs ? blobs.filter((b) => sel.has(b.sha256)).reduce((s, b) => s + b.size, 0) : 0

  async function del() {
    if (sel.size === 0) return
    if (!confirm(t('settings.storage.manager.confirmDelete', { count: sel.size, size: fmtBytes(selectedSize) }))) return
    await deleteMany([...sel])
  }

  async function delAll() {
    const deletable = (blobs ?? []).filter((b) => !prot.has(b.sha256))
    if (deletable.length === 0) return
    const total = deletable.reduce((s, b) => s + b.size, 0)
    if (!confirm(t('settings.storage.manager.confirmDeleteAll', { count: deletable.length, size: fmtBytes(total) }))) return
    await deleteMany(deletable.map((b) => b.sha256))
  }

  async function deleteMany(shas: string[]) {
    setBusy(true)
    for (const sha of shas) await deleteBlobBlossom(sha, server, loginMethod).catch(() => {})
    setBusy(false)
    onChanged?.()
    load()
  }

  return (
    <Modal onClose={onClose} title={t('settings.storage.free.title')} maxWidth="max-w-lg">
      <div className="p-4 space-y-3">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          <Trans k="settings.storage.manager.intro" code={Bold} />
        </p>

        {blobs && blobs.length > 0 && (
          <div className="flex items-center gap-1 text-xs">
            <span className="text-gray-500 dark:text-gray-400 mr-1">{t('settings.storage.manager.sort')}</span>
            <button onClick={() => setSort('size')} className={`px-2 py-1 rounded-lg ${sort === 'size' ? 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>{t('settings.storage.manager.sortSize')}</button>
            <button onClick={() => setSort('date')} className={`px-2 py-1 rounded-lg ${sort === 'date' ? 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>{t('settings.storage.manager.sortDate')}</button>
          </div>
        )}

        {err ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">{t('settings.storage.manager.error')}</p>
        ) : !blobs ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : blobs.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">{t('settings.storage.manager.empty')}</p>
        ) : (
          <div className="max-h-[50vh] overflow-y-auto divide-y divide-gray-100 dark:divide-amoled-border">
            {[...blobs].sort((a, b) => (sort === 'size' ? b.size - a.size : b.uploaded - a.uploaded)).map((b) => {
              const isProt = prot.has(b.sha256)
              return (
                <div key={b.sha256} className="flex items-center gap-3 py-2">
                  <button
                    onClick={() => !isProt && toggle(b.sha256)}
                    disabled={isProt}
                    aria-label={t('settings.storage.manager.select')}
                    className={`w-5 h-5 shrink-0 rounded border flex items-center justify-center ${isProt ? 'opacity-30 cursor-not-allowed border-gray-300 dark:border-amoled-border' : sel.has(b.sha256) ? 'bg-primary border-primary text-white dark:bg-purple-500 dark:border-purple-500' : 'border-gray-300 dark:border-amoled-border text-transparent hover:border-primary'}`}
                  >
                    <Icon name="check" className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-800 dark:text-gray-200">
                      {typeLabel(b.type, t)} {isProt && <span className="text-[10px] text-green-600 dark:text-green-400">{t('settings.storage.manager.inUse')}</span>}
                    </p>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 font-mono truncate">
                      {b.sha256.slice(0, 10)}… · {b.uploaded ? new Date(b.uploaded * 1000).toLocaleString(locale) : '-'}
                    </p>
                  </div>
                  <span className="text-xs text-gray-500 dark:text-gray-400 shrink-0">{fmtBytes(b.size)}</span>
                </div>
              )
            })}
          </div>
        )}

        {blobs && blobs.length > 0 && (
          <div className="space-y-2">
            <button
              onClick={del}
              disabled={sel.size === 0 || busy}
              className="w-full py-2.5 touch:min-h-11 rounded-xl bg-red-500 text-white text-sm font-medium hover:bg-red-600 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Icon name="trash" className="w-4 h-4" />
              {busy ? t('settings.storage.manager.deleting') : sel.size ? t('settings.storage.manager.deleteSelected', { count: sel.size, size: fmtBytes(selectedSize) }) : t('settings.storage.manager.selectPrompt')}
            </button>
            <button
              onClick={delAll}
              disabled={busy}
              className="w-full py-2 touch:min-h-11 rounded-xl border border-red-300 dark:border-red-500/40 text-red-600 dark:text-red-400 text-sm font-medium hover:bg-red-500/10 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Icon name="trash" className="w-4 h-4" /> {t('settings.storage.manager.deleteAll')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
