import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'
import { useAuthStore } from '../../store/authStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useDriveStore } from '../../store/driveStore'
import { listBlobsBlossom, deleteBlobBlossom, type BlossomBlob } from '../../lib/nostr/blossom'
import { fetchBackupPointer } from '../../lib/backup/pointer'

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

function typeLabel(type: string): string {
  if (type === 'application/vnd.flectos.backup') return 'Backup'
  if (type === 'application/vnd.flectos.drive-manifest') return 'Indice Drive'
  if (type === 'application/vnd.flectos.drive-share') return 'Condivisione'
  return 'File / allegato'
}

export function StorageManager({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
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
    if (!confirm(`Eliminare ${sel.size} elementi (${fmtBytes(selectedSize)})? L'operazione non è annullabile.`)) return
    await deleteMany([...sel])
  }

  async function delAll() {
    const deletable = (blobs ?? []).filter((b) => !prot.has(b.sha256))
    if (deletable.length === 0) return
    const total = deletable.reduce((s, b) => s + b.size, 0)
    if (!confirm(
      `Eliminare TUTTO (${deletable.length} elementi, ${fmtBytes(total)})?\n\n` +
      `Include i media inviati/ricevuti in chat e i file del Drive. Backup e indice Drive correnti restano intatti. ` +
      `Operazione NON annullabile.`,
    )) return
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
    <Modal onClose={onClose} title="Libera spazio" maxWidth="max-w-lg">
      <div className="p-4 space-y-3">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Elenco dei blob sul tuo Blossom. <b>Backup</b> e <b>Indice Drive</b> correnti sono protetti. Attenzione: “File / allegato” può essere sia un file del Drive sia un media inviato in chat — regolati su dimensione e data (ordina per <b>data</b> per raggruppare un upload Drive).
        </p>

        {blobs && blobs.length > 0 && (
          <div className="flex items-center gap-1 text-xs">
            <span className="text-gray-400 dark:text-gray-600 mr-1">Ordina:</span>
            <button onClick={() => setSort('size')} className={`px-2 py-1 rounded-lg ${sort === 'size' ? 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>Dimensione</button>
            <button onClick={() => setSort('date')} className={`px-2 py-1 rounded-lg ${sort === 'date' ? 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>Data</button>
          </div>
        )}

        {err ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">Impossibile leggere l’elenco dei blob.</p>
        ) : !blobs ? (
          <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : blobs.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">Nessun blob presente.</p>
        ) : (
          <div className="max-h-[50vh] overflow-y-auto divide-y divide-gray-100 dark:divide-amoled-border">
            {[...blobs].sort((a, b) => (sort === 'size' ? b.size - a.size : b.uploaded - a.uploaded)).map((b) => {
              const isProt = prot.has(b.sha256)
              return (
                <div key={b.sha256} className="flex items-center gap-3 py-2">
                  <button
                    onClick={() => !isProt && toggle(b.sha256)}
                    disabled={isProt}
                    aria-label="Seleziona"
                    className={`w-5 h-5 shrink-0 rounded border flex items-center justify-center ${isProt ? 'opacity-30 cursor-not-allowed border-gray-300 dark:border-amoled-border' : sel.has(b.sha256) ? 'bg-primary border-primary text-white dark:bg-purple-500 dark:border-purple-500' : 'border-gray-300 dark:border-amoled-border text-transparent hover:border-primary'}`}
                  >
                    <Icon name="check" className="w-3.5 h-3.5" />
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-800 dark:text-gray-200">
                      {typeLabel(b.type)} {isProt && <span className="text-[10px] text-green-600 dark:text-green-400">· in uso</span>}
                    </p>
                    <p className="text-[11px] text-gray-400 dark:text-gray-600 font-mono truncate">
                      {b.sha256.slice(0, 10)}… · {b.uploaded ? new Date(b.uploaded * 1000).toLocaleString('it-IT') : '—'}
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
              className="w-full py-2.5 rounded-xl bg-red-500 text-white text-sm font-medium hover:bg-red-600 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Icon name="trash" className="w-4 h-4" />
              {busy ? 'Elimino…' : sel.size ? `Elimina ${sel.size} · libera ${fmtBytes(selectedSize)}` : 'Seleziona elementi da eliminare'}
            </button>
            <button
              onClick={delAll}
              disabled={busy}
              className="w-full py-2 rounded-xl border border-red-300 dark:border-red-500/40 text-red-600 dark:text-red-400 text-sm font-medium hover:bg-red-500/10 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              <Icon name="trash" className="w-4 h-4" /> Elimina tutto (tranne backup e indice Drive)
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
