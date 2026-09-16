import { useEffect, useRef, useState, type DragEvent } from 'react'
import { copyText } from '../../lib/clipboard'
import { useNavigate } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { Modal } from '../ui/Modal'
import { DriveThumb } from './DriveThumb'
import { useDriveStore, MAX_FILE_BYTES } from '../../store/driveStore'
import { useAuthStore } from '../../store/authStore'
import { useContactsStore } from '../../store/contactsStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName, shortNpub } from '../../lib/displayName'
import { resolvePubkeyInput } from '../../lib/nostr/nip05'
import { driveAvailable, downloadFileBlob, streamFileToWritable } from '../../lib/drive/driveService'
import { listFolder, searchFiles, normFolder, allFolders, ATTACHMENTS_FOLDER, type DriveEntry } from '../../lib/drive/manifest'
import { useUpgradeStore } from '../../store/upgradeStore'
import { useSettingsStore } from '../../store/settingsStore'

// Giorni residui prima della scadenza di un allegato chat (null = "Mai"/permanente).
function attachmentDaysLeft(entry: DriveEntry, retentionDays: number): number | null {
  if (entry.origin !== 'chat' || entry.folder !== ATTACHMENTS_FOLDER || retentionDays <= 0) return null
  return Math.ceil((entry.createdAt + retentionDays * 86400 - Date.now() / 1000) / 86400)
}

const EMPTY_CONTACTS: string[] = [] // riferimento stabile per il fallback del selettore
// Oltre questa soglia, se il browser non ha lo streaming su disco (File System
// Access API), il download via Blob in memoria è rischioso → avvisa invece di tentare.
const BLOB_DOWNLOAD_MAX = 1024 * 1024 * 1024 // 1 GB

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text'

// Estensione → tipo di anteprima, per i file col MIME generico (octet-stream):
// diversi upload perdono il type, ma l'estensione basta a decidere come mostrarli.
const PREVIEW_EXT: Record<string, PreviewKind> = {
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image', avif: 'image', heic: 'image',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', ogv: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', oga: 'audio', m4a: 'audio', opus: 'audio', aac: 'audio', flac: 'audio',
  pdf: 'pdf',
  txt: 'text', md: 'text', csv: 'text', log: 'text', json: 'text', xml: 'text', yaml: 'text', yml: 'text',
}

// Come mostrare in anteprima una entry: dal MIME, con fallback sull'estensione del
// nome. null = nessuna anteprima possibile → si scarica. PURA. Esportata per i test.
export function previewKind(entry: DriveEntry): PreviewKind | null {
  const m = entry.mime
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  if (m === 'application/pdf') return 'pdf'
  if (m.startsWith('text/') || m === 'application/json' || m === 'application/xml') return 'text'
  const ext = entry.name.split('.').pop()?.toLowerCase()
  return ext ? (PREVIEW_EXT[ext] ?? null) : null
}

// Cap del testo mostrato in anteprima (i file di testo enormi non bloccano la UI).
const PREVIEW_TEXT_MAX = 200_000

// Drive cifrato E2EE (Fase Drive): file arbitrari su Blossom, indicizzati dal
// manifest cifrato. Rotta /drive (HashRouter -> flectos.com/#/drive).
export function DrivePage() {
  const navigate = useNavigate()
  const { manifest, loaded, loading, loadError, folder, progress, load, setFolder, uploadFiles, remove, rename, move, share, removeMany, moveMany, renameFolder, deleteFolder, undoable, undoDelete, revokeShare, shareToContact, recoverDrive, resetDrive } = useDriveStore()
  const ownerPubkey = useAuthStore((s) => s.publicKey)
  // Seleziona la MAPPA (riferimento stabile) e deriva la lista: un selettore che
  // ritorna `?? []` creerebbe un nuovo array a ogni render → loop (React #185).
  const contactsMap = useContactsStore((s) => s.contacts)
  const contacts = (ownerPubkey && contactsMap[ownerPubkey]) || EMPTY_CONTACTS
  const getNickname = useNicknameStore((s) => s.getNickname)
  const attachmentRetentionDays = useSettingsStore((s) => s.attachmentRetentionDays)
  const [available] = useState(driveAvailable())
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const [query, setQuery] = useState('')
  const [dragId, setDragId] = useState<string | null>(null) // file trascinato
  const [dropFolder, setDropFolder] = useState<string | null>(null) // target evidenziato
  const [shareEntry, setShareEntry] = useState<DriveEntry | null>(null)
  const [shareUrl, setShareUrl] = useState<string | null>(null)
  const [shareCopied, setShareCopied] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareNpub, setShareNpub] = useState('')
  const [shareSentTo, setShareSentTo] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ entry: DriveEntry; url: string; kind: PreviewKind; text?: string } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [dl, setDl] = useState<{ name: string; done: number; total: number } | null>(null)
  const [rowMenu, setRowMenu] = useState<string | null>(null) // id riga col menu "…" aperto (mobile)
  const [recovering, setRecovering] = useState(false)
  const [recoverNote, setRecoverNote] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [movePicker, setMovePicker] = useState(false)
  const [manageShares, setManageShares] = useState(false)
  const [sort, setSort] = useState<'name' | 'date' | 'size'>('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [grid, setGrid] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (available && !loaded) void load()
  }, [available, loaded, load])

  // La selezione si azzera cambiando cartella o entrando/uscendo dalla ricerca.
  useEffect(() => { setSelected(new Set()) }, [folder, query])

  // Se la tab viene nascosta/chiusa, esegue subito la GC differita (anti-orfani).
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') useDriveStore.getState().flushPendingGc() }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  // Chiude il menu "…" della riga con un click fuori.
  useEffect(() => {
    if (!rowMenu) return
    const close = () => setRowMenu(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [rowMenu])

  const selectedEntries = manifest ? manifest.files.filter((f) => selected.has(f.id)) : []
  function toggleSel(id: string) {
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }
  function clearSel() { setSelected(new Set()) }

  async function bulkDelete() {
    if (selectedEntries.length === 0 || !confirm(`Eliminare ${selectedEntries.length} file?`)) return
    await removeMany(selectedEntries)
    clearSel()
  }
  async function bulkDownload() {
    for (const e of selectedEntries) await doDownload(e)
    clearSel()
  }
  async function bulkMove(target: string) {
    await moveMany(selectedEntries, target)
    setMovePicker(false)
    clearSel()
  }

  const searching = query.trim().length > 0
  // In ricerca: risultati flat da tutte le cartelle. Altrimenti la cartella corrente.
  const view = searching
    ? { files: manifest ? searchFiles(manifest, query) : [], subfolders: [] as string[] }
    : manifest
    ? listFolder(manifest, folder)
    : { files: [], subfolders: [] }
  const crumbs = folder === '/' ? [] : folder.split('/').filter(Boolean)
  const sortedFiles = [...view.files].sort((a, b) => {
    const r = sort === 'name' ? a.name.localeCompare(b.name) : sort === 'size' ? a.size - b.size : a.createdAt - b.createdAt
    return sortDir === 'asc' ? r : -r
  })

  function doRename(entry: DriveEntry) {
    const name = prompt('Nuovo nome', entry.name)?.trim()
    if (name && name !== entry.name) void rename(entry, name)
  }

  // "Conserva nel Drive": sposta l'allegato fuori da /allegati → diventa permanente
  // (la scadenza dipende dalla cartella). Lo mettiamo nella root.
  function doKeep(entry: DriveEntry) {
    void move(entry, '/')
    setNote(`“${entry.name}” conservato nel Drive: non scadrà più.`)
  }

  function doRenameFolder(path: string, name: string) {
    const nn = prompt('Nuovo nome cartella', name)?.trim()
    if (nn && nn !== name) void renameFolder(path, nn)
  }
  function doDeleteFolder(path: string, name: string) {
    if (confirm(`Eliminare la cartella "${name}" e tutto il suo contenuto?`)) void deleteFolder(path)
  }

  // --- drag & drop interno: sposta un file in un'altra cartella --------------
  function onFolderDragOver(e: DragEvent, target: string) {
    if (!dragId) return // solo per il drag interno di un file
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dropFolder !== target) setDropFolder(target)
  }
  function onFolderDrop(e: DragEvent, target: string) {
    if (!dragId) return
    e.preventDefault()
    e.stopPropagation() // non far partire l'onDrop di upload del body
    const id = e.dataTransfer.getData('text/plain') || dragId
    setDragId(null)
    setDropFolder(null)
    const entry = manifest?.files.find((f) => f.id === id)
    if (!entry || normFolder(entry.folder) === normFolder(target)) return
    void move(entry, target)
  }

  async function doUpload(files: File[]) {
    if (files.length === 0) return
    setBusy(true)
    setNote(null)
    const r = await uploadFiles(files)
    const parts: string[] = []
    if (r.uploaded) parts.push(`${r.uploaded} caricati`)
    if (r.tooLarge.length) parts.push(`${r.tooLarge.length} troppo grandi (max ${Math.round(MAX_FILE_BYTES / 1024 / 1024 / 1024)} GB)`)
    if (r.failed) parts.push(`${r.failed} falliti`)
    if (r.quotaHit) parts.push('spazio esaurito')
    if (r.error) parts.push(`- ${r.error}`)
    setNote(parts.join(' · ') || null)
    setBusy(false)
  }

  async function doRecover() {
    setRecovering(true)
    setRecoverNote(null)
    const r = await recoverDrive()
    if (r === 'recovered') setRecoverNote(null)
    else if (r === 'no-key') setRecoverNote('Nessuna chiave da recuperare su questo dispositivo: il Drive è stato cifrato con un altro accesso i cui dati locali non sono più presenti.')
    else setRecoverNote('Recupero non riuscito. Riprova.')
    setRecovering(false)
  }

  async function doReset() {
    if (!confirm('Ripristinare il Drive? L’indice attuale (non leggibile con questo accesso) verrà sostituito da un Drive vuoto. I file caricati a mano non saranno più elencati, ma la cartella “allegati” si ricostruisce da sola dalle chat. Procedere?')) return
    setRecovering(true)
    try {
      await resetDrive()
    } catch {
      setRecoverNote('Ripristino non riuscito. Riprova.')
    }
    setRecovering(false)
  }

  function isPreviewable(entry: DriveEntry): boolean {
    return previewKind(entry) !== null
  }

  async function doPreview(entry: DriveEntry) {
    const kind = previewKind(entry)
    if (!kind) return
    setNote(null)
    setPreviewLoading(true)
    try {
      const blob = await downloadFileBlob(entry)
      const url = URL.createObjectURL(blob)
      // Il testo lo leggiamo qui e lo mostriamo in un <pre> (niente iframe/CSP).
      const text = kind === 'text' ? (await blob.text()).slice(0, PREVIEW_TEXT_MAX) : undefined
      setPreview({ entry, url, kind, text })
    } catch {
      setNote(`Anteprima di "${entry.name}" non riuscita.`)
    }
    setPreviewLoading(false)
  }

  function closePreview() {
    if (preview) URL.revokeObjectURL(preview.url)
    setPreview(null)
  }

  function doShare(entry: DriveEntry) {
    setShareEntry(entry)
    setShareUrl(null)
    setShareCopied(false)
    setShareNpub('')
    setShareSentTo(null)
  }

  async function createPublicLink() {
    if (!shareEntry) return
    setShareBusy(true)
    try {
      setShareUrl(await share(shareEntry))
    } catch {
      setNote(`Creazione del link per "${shareEntry.name}" non riuscita.`)
    }
    setShareBusy(false)
  }

  async function sendShareTo(pubkey: string, label: string) {
    if (!shareEntry) return
    setShareBusy(true)
    try {
      await shareToContact(shareEntry, pubkey)
      setShareSentTo(label)
    } catch {
      setNote(`Invio a ${label} non riuscito.`)
    }
    setShareBusy(false)
  }

  // Accetta npub, pubkey hex O identificativo NIP-05 (nome@dominio): riusa il
  // resolver unificato di chat/gruppi. Per il NIP-05 mostra l'indirizzo come label.
  async function sendToRecipient() {
    const v = shareNpub.trim()
    if (!v) return
    setShareBusy(true)
    const res = await resolvePubkeyInput(v)
    setShareBusy(false)
    if (!res.ok) {
      setNote(res.reason === 'nip05_not_found'
        ? 'NIP-05 non trovato o non raggiungibile.'
        : 'Destinatario non valido: usa npub o nome@dominio (NIP-05).')
      return
    }
    const isNip05 = v.includes('@') && !v.startsWith('npub1')
    void sendShareTo(res.pubkey, isNip05 ? v : shortNpub(res.pubkey))
  }

  async function doDownload(entry: DriveEntry) {
    // File System Access API: streaming su disco senza bufferizzare l'intero file
    // (essenziale per i file da GB). Fallback: Blob + object URL sui browser senza API.
    const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker
    // Senza streaming su disco (iOS/mobile), il file va in un Blob in memoria → oltre
    // ~1GB rischia di far crashare il browser. Meglio avvisare che tentare.
    if (!picker && entry.size > BLOB_DOWNLOAD_MAX) {
      setNote(`"${entry.name}" (${Math.round(entry.size / 1024 / 1024 / 1024)} GB) è troppo grande per il download su questo browser. Usa Chrome/Edge desktop (scarica in streaming su disco).`)
      return
    }
    // Progresso solo per i file multi-chunk (per i piccoli sarebbe un flash inutile).
    const onP = (done: number, total: number) => { if (total > 1) setDl({ name: entry.name, done, total }) }
    try {
      if (picker) {
        let handle: FileSystemFileHandle
        try {
          handle = await picker({ suggestedName: entry.name })
        } catch {
          return // l'utente ha annullato il selettore
        }
        const writable = await handle.createWritable()
        await streamFileToWritable(entry, writable, onP)
        return
      }
      const blob = await downloadFileBlob(entry, onP)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = entry.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch {
      setNote(`Download di "${entry.name}" fallito.`)
    } finally {
      setDl(null)
    }
  }

  return (
    <div
      className="flex flex-col h-[100dvh] bg-gray-50 dark:bg-amoled-bg dark:text-gray-100"
      // Safe-area iOS (vedi ChatLayout): tiene header e azioni sotto lo status bar.
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      {/* header */}
      <div className="flex items-center gap-2 px-4 h-14 border-b border-gray-200 dark:border-amoled-border shrink-0">
        <button onClick={() => navigate('/')} aria-label="Torna alle chat" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated">
          <Icon name="back" className="w-5 h-5" />
        </button>
        <h1 className="font-semibold text-sm text-gray-900 dark:text-gray-100">File</h1>
        <div className="flex-1" />
        <button
          onClick={() => {
            const name = prompt('Nome della cartella')?.trim()
            if (name) setFolder(`${folder === '/' ? '' : folder}/${name}`)
          }}
          className="px-3 py-1.5 rounded-lg text-sm border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated"
        >
          Nuova cartella
        </button>
        <button
          onClick={() => fileInput.current?.click()}
          disabled={!available || busy || !!loadError}
          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg hover:brightness-110 disabled:opacity-60"
        >
          {busy ? 'Carico…' : 'Carica file'}
        </button>
        <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { doUpload([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>

      {/* breadcrumb + ricerca */}
      <div className="flex items-center gap-2 px-4 py-2 shrink-0">
        <div className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 min-w-0 flex-1">
          {searching ? (
            <span className="text-gray-400 dark:text-gray-600 truncate">Risultati per “{query.trim()}”</span>
          ) : (
            <>
              <button
                onClick={() => setFolder('/')}
                onDragOver={(e) => onFolderDragOver(e, '/')}
                onDragLeave={() => setDropFolder(null)}
                onDrop={(e) => onFolderDrop(e, '/')}
                className={`rounded px-1 hover:text-gray-800 dark:hover:text-gray-200 ${dropFolder === '/' ? 'bg-primary/10 dark:bg-purple-500/20 ring-1 ring-primary/40' : ''}`}
              >
                Home
              </button>
              {crumbs.map((c, i) => {
                const path = '/' + crumbs.slice(0, i + 1).join('/')
                return (
                  <span key={i} className="flex items-center gap-1">
                    <span className="text-gray-300 dark:text-gray-600">/</span>
                    <button
                      onClick={() => setFolder(path)}
                      onDragOver={(e) => onFolderDragOver(e, path)}
                      onDragLeave={() => setDropFolder(null)}
                      onDrop={(e) => onFolderDrop(e, path)}
                      className={`rounded px-1 truncate hover:text-gray-800 dark:hover:text-gray-200 ${dropFolder === path ? 'bg-primary/10 dark:bg-purple-500/20 ring-1 ring-primary/40' : ''}`}
                    >
                      {c}
                    </button>
                  </span>
                )
              })}
            </>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as 'name' | 'date' | 'size')}
            className="py-1.5 px-2 rounded-lg text-sm border border-gray-200 dark:border-amoled-border bg-transparent text-gray-600 dark:text-gray-400"
            title="Ordina per"
          >
            <option value="name">Nome</option>
            <option value="date">Data</option>
            <option value="size">Dimensione</option>
          </select>
          <button
            onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            aria-label="Direzione ordinamento"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-amoled-border hover:bg-gray-100 dark:hover:bg-amoled-elevated"
          >
            <Icon name="chevronDown" className={`w-4 h-4 ${sortDir === 'asc' ? 'rotate-180' : ''}`} />
          </button>
          <button
            onClick={() => setGrid((g) => !g)}
            aria-label={grid ? 'Vista elenco' : 'Vista griglia'}
            className={`w-8 h-8 rounded-lg flex items-center justify-center border border-gray-200 dark:border-amoled-border hover:bg-gray-100 dark:hover:bg-amoled-elevated ${grid ? 'text-primary dark:text-purple-300' : 'text-gray-500 dark:text-gray-400'}`}
          >
            <Icon name="image" className="w-4 h-4" />
          </button>
        </div>
        <div className="relative shrink-0">
          <Icon name="search" className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cerca file"
            className="w-32 pl-7 pr-2 py-1.5 rounded-lg text-sm border border-gray-200 dark:border-amoled-border bg-transparent text-gray-800 dark:text-gray-200"
          />
        </div>
      </div>

      {selected.size > 0 && (
        <div className="flex items-center gap-1 px-4 py-2 bg-primary/5 dark:bg-purple-500/10 border-y border-primary/20 dark:border-purple-500/20 shrink-0">
          <span className="text-sm font-medium text-primary dark:text-purple-300">{selected.size} selezionati</span>
          <div className="flex-1" />
          <button onClick={() => setMovePicker(true)} className="px-3 py-1.5 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-amoled-elevated">Sposta</button>
          <button onClick={bulkDownload} className="px-3 py-1.5 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-amoled-elevated">Scarica</button>
          <button onClick={bulkDelete} className="px-3 py-1.5 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-500/10">Elimina</button>
          <button onClick={clearSel} aria-label="Annulla selezione" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-white/60 dark:hover:bg-amoled-elevated"><Icon name="close" className="w-4 h-4" /></button>
        </div>
      )}

      {note && <p className="px-4 pb-1 text-xs text-amber-600 dark:text-amber-400 shrink-0">{note}</p>}

      {progress && (
        <div className="px-4 pb-2 shrink-0">
          <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400 mb-1">
            <span className="truncate">
              Carico “{progress.name}”{progress.count > 1 ? ` (${progress.index}/${progress.count})` : ''}
            </span>
            <span className="font-mono shrink-0 ml-2">{Math.round((progress.done / progress.total) * 100)}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-gray-200 dark:bg-amoled-muted overflow-hidden">
            <div className="h-full bg-gradient-to-br from-primary-light to-purple-500 transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        </div>
      )}

      {dl && (
        <div className="px-4 pb-2 shrink-0">
          <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400 mb-1">
            <span className="truncate">Scarico “{dl.name}”</span>
            <span className="font-mono shrink-0 ml-2">{Math.round((dl.done / dl.total) * 100)}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-gray-200 dark:bg-amoled-muted overflow-hidden">
            <div className="h-full bg-gradient-to-br from-sky-400 to-sky-500 transition-all" style={{ width: `${(dl.done / dl.total) * 100}%` }} />
          </div>
        </div>
      )}

      {/* body */}
      <div
        onDragOver={(e) => { if (dragId) return; e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { if (dragId) return; e.preventDefault(); setDrag(false); doUpload([...e.dataTransfer.files]) }}
        className={`flex-1 overflow-y-auto px-4 pb-6 ${drag ? 'bg-primary/5 dark:bg-purple-500/10' : ''}`}
      >
        {!available ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-2">
            <p className="text-sm text-gray-600 dark:text-gray-400">Drive non disponibile</p>
            <p className="text-xs text-gray-400 dark:text-gray-600">Serve un login con nsec (chiave locale) per cifrare e sincronizzare i file.</p>
          </div>
        ) : loading && !loaded ? (
          <div className="flex justify-center mt-16"><div className="w-6 h-6 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : loadError ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center mx-auto text-amber-600 dark:text-amber-400">
              <Icon name="alert" className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium text-gray-800 dark:text-gray-200">Indice del Drive non caricato</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {loadError === 'unreachable'
                ? 'Il manifest cifrato non è raggiungibile sul server in questo momento.'
                : 'Il manifest cifrato non è leggibile con l’accesso attuale (spesso: hai cambiato metodo di login). Ho già tentato il recupero automatico (rollback al manifest precedente + vecchie chiavi/escrow) senza riuscirci.'}
              {' '}Per sicurezza il Drive è in <b>sola lettura</b>: non carico né modifico nulla, così i tuoi file esistenti non rischiano di essere sovrascritti.
            </p>
            {recoverNote && <p className="text-xs text-amber-600 dark:text-amber-400">{recoverNote}</p>}
            <div className="flex flex-col gap-2 pt-1">
              {loadError === 'invalid' && (
                <button onClick={doRecover} disabled={recovering} className="px-4 py-2 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60">
                  <Icon name="key" className="w-4 h-4" /> {recovering ? 'Attendere…' : 'Riprova recupero'}
                </button>
              )}
              <button onClick={() => void load()} disabled={recovering} className="px-4 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm font-medium text-gray-700 dark:text-gray-300 inline-flex items-center justify-center gap-2 disabled:opacity-60">
                <Icon name="refresh" className="w-4 h-4" /> Riprova
              </button>
              <button onClick={doReset} disabled={recovering} className="px-4 py-2 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center justify-center gap-2 disabled:opacity-60">
                <Icon name="trash" className="w-4 h-4" /> Ripristina Drive (riparti da zero)
              </button>
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-600 pt-1">
              Suggerimento: per un account, usa <b>sempre lo stesso metodo di login</b>. Cambiando accesso, i dati cifrati con quello precedente possono diventare illeggibili.
            </p>
          </div>
        ) : view.files.length === 0 && view.subfolders.length === 0 ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-1">
            <p className="text-sm text-gray-500 dark:text-gray-400">Cartella vuota</p>
            <p className="text-xs text-gray-400 dark:text-gray-600">Trascina qui i file o usa “Carica file”. Sono cifrati sul tuo dispositivo.</p>
          </div>
        ) : grid ? (
          <div className="max-w-4xl mx-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {view.subfolders.map((sf) => {
              const path = normFolder(`${folder === '/' ? '' : folder}/${sf}`)
              const isAtt = path === ATTACHMENTS_FOLDER
              return (
                <button
                  key={sf}
                  onClick={() => setFolder(path)}
                  onDragOver={(e) => onFolderDragOver(e, path)}
                  onDragLeave={() => setDropFolder(null)}
                  onDrop={(e) => onFolderDrop(e, path)}
                  className={`flex flex-col items-center justify-center gap-2 p-3 rounded-xl border aspect-square ${dropFolder === path ? 'border-primary bg-primary/10 dark:bg-purple-500/20' : 'border-gray-100 dark:border-amoled-border hover:bg-gray-50 dark:hover:bg-amoled-elevated'}`}
                >
                  <span className="w-12 h-12 rounded-xl bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center text-lg font-bold">
                    {isAtt ? <Icon name="clip" className="w-6 h-6" /> : '/'}
                  </span>
                  <span className="text-xs text-gray-700 dark:text-gray-300 truncate w-full text-center">{sf}</span>
                </button>
              )
            })}
            {sortedFiles.map((f) => (
              <div
                key={f.id}
                draggable={!searching}
                onDragStart={(e) => { e.dataTransfer.setData('text/plain', f.id); e.dataTransfer.effectAllowed = 'move'; setDragId(f.id) }}
                onDragEnd={() => { setDragId(null); setDropFolder(null) }}
                className={`relative flex flex-col rounded-xl border overflow-hidden group ${selected.has(f.id) ? 'border-primary ring-1 ring-primary/40' : 'border-gray-100 dark:border-amoled-border'} ${dragId === f.id ? 'opacity-40' : ''}`}
              >
                <button
                  onClick={() => (isPreviewable(f) ? doPreview(f) : doDownload(f))}
                  className="aspect-square bg-gray-50 dark:bg-amoled-bg flex items-center justify-center overflow-hidden"
                >
                  <DriveThumb entry={f} />
                </button>
                <div className="p-2 min-w-0">
                  <p className="text-xs text-gray-800 dark:text-gray-200 truncate">{f.name}</p>
                  {f.origin === 'chat' && f.chat && !f.chat.key && (
                    <p className="text-[10px] text-red-600 dark:text-red-400">non cifrato</p>
                  )}
                  {(() => {
                    const d = attachmentDaysLeft(f, attachmentRetentionDays)
                    if (d != null) return (
                      <p className={`text-[10px] ${d <= 30 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-400 dark:text-gray-600'}`}>
                        {d <= 0 ? 'In scadenza' : `Scade tra ${d} gg`}
                      </p>
                    )
                    return <p className="text-[10px] text-gray-400 dark:text-gray-600">{fmtBytes(f.size)}</p>
                  })()}
                </div>
                <button
                  onClick={() => toggleSel(f.id)}
                  aria-label={selected.has(f.id) ? 'Deseleziona' : 'Seleziona'}
                  className={`absolute top-1.5 left-1.5 w-5 h-5 rounded border flex items-center justify-center ${selected.has(f.id) ? 'bg-primary border-primary text-white dark:bg-purple-500 dark:border-purple-500' : 'bg-white/80 dark:bg-black/50 border-gray-300 dark:border-amoled-border text-transparent'}`}
                >
                  <Icon name="check" className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => doShare(f)} aria-label="Condividi" className="absolute top-1.5 right-1.5 w-7 h-7 rounded-md bg-white/80 dark:bg-black/50 text-gray-500 dark:text-gray-300 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100">
                  <Icon name="link" className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="max-w-2xl mx-auto divide-y divide-gray-100 dark:divide-amoled-border">
            {view.subfolders.map((sf) => {
              const path = normFolder(`${folder === '/' ? '' : folder}/${sf}`)
              const isAtt = path === ATTACHMENTS_FOLDER
              return (
                <div
                  key={sf}
                  onDragOver={(e) => onFolderDragOver(e, path)}
                  onDragLeave={() => setDropFolder(null)}
                  onDrop={(e) => onFolderDrop(e, path)}
                  className={`flex items-center gap-3 py-2.5 rounded-lg px-2 group ${dropFolder === path ? 'bg-primary/10 dark:bg-purple-500/20 ring-1 ring-primary/40' : 'hover:bg-gray-100 dark:hover:bg-amoled-elevated'}`}
                >
                  <button onClick={() => setFolder(path)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                    <span className="w-8 h-8 rounded-lg bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center text-xs font-bold shrink-0">
                      {isAtt ? <Icon name="clip" className="w-4 h-4" /> : '/'}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm text-gray-800 dark:text-gray-200 truncate">{sf}</span>
                      {isAtt && (
                        <span className="block text-[11px] text-gray-400 dark:text-gray-600 truncate">
                          {attachmentRetentionDays > 0 ? `Eliminati dopo ${attachmentRetentionDays} giorni` : 'Nessuna scadenza'}
                        </span>
                      )}
                    </span>
                  </button>
                  {/* /allegati è una cartella di sistema: non si rinomina né elimina. */}
                  {!isAtt && (
                    <>
                      <button onClick={() => doRenameFolder(path, sf)} aria-label="Rinomina cartella" className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-gray-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 hover:bg-gray-200 dark:hover:bg-amoled-muted hover:text-gray-700 dark:hover:text-gray-300">
                        <Icon name="edit" className="w-4 h-4" />
                      </button>
                      <button onClick={() => doDeleteFolder(path, sf)} aria-label="Elimina cartella" className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-gray-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 hover:bg-red-500/10 hover:text-red-500">
                        <Icon name="trash" className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <Icon name="chevronDown" className="w-4 h-4 -rotate-90 text-gray-300 dark:text-gray-600 shrink-0" />
                </div>
              )
            })}
            {sortedFiles.map((f) => (
              <div
                key={f.id}
                draggable={!searching}
                onDragStart={(e) => { e.dataTransfer.setData('text/plain', f.id); e.dataTransfer.effectAllowed = 'move'; setDragId(f.id) }}
                onDragEnd={() => { setDragId(null); setDropFolder(null) }}
                className={`flex items-center gap-3 py-2.5 px-2 group rounded-lg ${dragId === f.id ? 'opacity-40' : ''} ${selected.has(f.id) ? 'bg-primary/5 dark:bg-purple-500/10' : ''} ${!searching ? 'cursor-grab active:cursor-grabbing' : ''}`}
              >
                <button
                  onClick={() => toggleSel(f.id)}
                  aria-label={selected.has(f.id) ? 'Deseleziona' : 'Seleziona'}
                  className={`w-5 h-5 shrink-0 rounded border flex items-center justify-center transition-colors ${selected.has(f.id) ? 'bg-primary border-primary text-white dark:bg-purple-500 dark:border-purple-500' : 'border-gray-300 dark:border-amoled-border text-transparent hover:border-primary'}`}
                >
                  <Icon name="check" className="w-3.5 h-3.5" />
                </button>
                <span className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-amoled-elevated text-gray-400 flex items-center justify-center">
                  <Icon name={f.mime.startsWith('image/') ? 'image' : f.mime.startsWith('video/') ? 'video' : f.mime.startsWith('audio/') ? 'music' : 'clip'} className="w-4 h-4" />
                </span>
                <button
                  onClick={() => (isPreviewable(f) ? doPreview(f) : doDownload(f))}
                  className="flex-1 min-w-0 text-left"
                  title={isPreviewable(f) ? 'Anteprima' : 'Scarica'}
                >
                  <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{f.name}</p>
                  <p className="text-[11px] text-gray-400 dark:text-gray-600 truncate flex items-center gap-1.5">
                    {f.size > 0 && <span>{fmtBytes(f.size)}</span>}
                    {searching && f.folder !== '/' && <span>· {f.folder}</span>}
                    {f.origin === 'chat' && f.chat && !f.chat.key && (
                      <span className="px-1.5 py-0.5 rounded-full whitespace-nowrap bg-red-500/15 text-red-600 dark:text-red-400">non cifrato</span>
                    )}
                    {(() => {
                      const d = attachmentDaysLeft(f, attachmentRetentionDays)
                      if (d == null) return null
                      return (
                        <span className={`px-1.5 py-0.5 rounded-full whitespace-nowrap ${d <= 30 ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-gray-500/10 text-gray-500 dark:text-gray-400'}`}>
                          {d <= 0 ? 'In scadenza' : `Scade tra ${d} gg`}
                        </span>
                      )
                    })()}
                  </p>
                </button>
                {/* Azioni: inline su desktop, in un menu "…" su mobile (riga meno affollata) */}
                <div className="hidden sm:flex items-center">
                  {isPreviewable(f) && (
                    <button onClick={() => doPreview(f)} aria-label="Anteprima" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                      <Icon name="eye" className="w-4 h-4" />
                    </button>
                  )}
                  {f.origin === 'chat' && f.folder === ATTACHMENTS_FOLDER && (
                    <button onClick={() => doKeep(f)} aria-label="Conserva nel Drive" title="Conserva nel Drive (non scadrà)" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-primary/10 hover:text-primary dark:hover:text-purple-300">
                      <Icon name="star" className="w-4 h-4" />
                    </button>
                  )}
                  <button onClick={() => doShare(f)} aria-label="Condividi" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="link" className="w-4 h-4" />
                  </button>
                  <button onClick={() => doRename(f)} aria-label="Rinomina" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="edit" className="w-4 h-4" />
                  </button>
                  <button onClick={() => doDownload(f)} aria-label="Scarica" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="download" className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => { if (confirm(`Eliminare “${f.name}”?`)) void remove(f) }}
                    aria-label="Elimina"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-red-500/10 hover:text-red-500"
                  >
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </div>
                <div className="relative sm:hidden shrink-0">
                  <button onClick={(e) => { e.stopPropagation(); setRowMenu(rowMenu === f.id ? null : f.id) }} aria-label="Azioni" className="w-8 h-8 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated">
                    <Icon name="dots" className="w-4 h-4" />
                  </button>
                  {rowMenu === f.id && (
                    <div className="absolute right-0 top-full mt-1 z-20 min-w-[9rem] bg-white dark:bg-amoled-elevated border border-gray-100 dark:border-amoled-border rounded-xl shadow-lg py-1">
                      {isPreviewable(f) && (
                        <button onClick={() => { setRowMenu(null); doPreview(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                          <Icon name="eye" className="w-4 h-4 text-gray-400" /> Anteprima
                        </button>
                      )}
                      {f.origin === 'chat' && f.folder === ATTACHMENTS_FOLDER && (
                        <button onClick={() => { setRowMenu(null); doKeep(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-primary dark:text-purple-300 hover:bg-primary/10">
                          <Icon name="star" className="w-4 h-4" /> Conserva nel Drive
                        </button>
                      )}
                      <button onClick={() => { setRowMenu(null); doShare(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="link" className="w-4 h-4 text-gray-400" /> Condividi
                      </button>
                      <button onClick={() => { setRowMenu(null); doDownload(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="download" className="w-4 h-4 text-gray-400" /> Scarica
                      </button>
                      <button onClick={() => { setRowMenu(null); doRename(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="edit" className="w-4 h-4 text-gray-400" /> Rinomina
                      </button>
                      <button onClick={() => { setRowMenu(null); if (confirm(`Eliminare “${f.name}”?`)) void remove(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-500/10">
                        <Icon name="trash" className="w-4 h-4" /> Elimina
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* footer: spazio + condivisioni */}
      {available && (
        <div className="px-4 py-2 border-t border-gray-100 dark:border-amoled-border shrink-0 flex items-center justify-center gap-4">
          <button onClick={() => useUpgradeStore.getState().show()} className="text-xs text-primary dark:text-purple-300 hover:underline">
            Aumenta lo spazio
          </button>
          {manifest && manifest.shares.length > 0 && (
            <button onClick={() => setManageShares(true)} className="text-xs text-gray-500 dark:text-gray-400 hover:underline inline-flex items-center gap-1">
              <Icon name="link" className="w-3.5 h-3.5" /> Condivisioni ({manifest.shares.length})
            </button>
          )}
        </div>
      )}

      {shareEntry && (
        <Modal onClose={() => setShareEntry(null)} title={`Condividi “${shareEntry.name}”`} maxWidth="max-w-md">
          <div className="p-5 space-y-4">
            {shareSentTo ? (
              <div className="text-center py-4 space-y-3">
                <div className="w-12 h-12 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
                  <Icon name="check" className="w-6 h-6" />
                </div>
                <p className="text-sm text-gray-700 dark:text-gray-300">Inviato a <span className="font-medium">{shareSentTo}</span> come messaggio cifrato.</p>
                <button onClick={() => setShareEntry(null)} className="w-full py-2.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium">Fatto</button>
              </div>
            ) : (
              <>
                {/* Invia a un contatto (gift-wrap NIP-17) */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">Invia a un contatto</p>
                  {contacts.length > 0 ? (
                    <div className="max-h-40 overflow-y-auto space-y-0.5">
                      {contacts.map((pk) => {
                        const label = resolveDisplayName(getNickname(pk), null, pk)
                        return (
                          <button key={pk} disabled={shareBusy} onClick={() => sendShareTo(pk, label)} className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-left hover:bg-gray-100 dark:hover:bg-amoled-elevated disabled:opacity-50">
                            <span className="w-7 h-7 rounded-full bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center text-xs font-semibold shrink-0">{label.slice(0, 1).toUpperCase()}</span>
                            <span className="text-sm text-gray-800 dark:text-gray-200 truncate">{label}</span>
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-400 dark:text-gray-600">Nessun contatto salvato.</p>
                  )}
                  <div className="flex gap-2">
                    <input
                      value={shareNpub}
                      onChange={(e) => setShareNpub(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void sendToRecipient() }}
                      placeholder="npub1… o nome@dominio"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="flex-1 py-1.5 px-2 rounded-lg text-sm border border-gray-200 dark:border-amoled-border bg-transparent text-gray-800 dark:text-gray-200"
                    />
                    <button onClick={() => void sendToRecipient()} disabled={shareBusy || !shareNpub.trim()} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 disabled:opacity-50">Invia</button>
                  </div>
                </div>

                {/* Oppure link pubblico */}
                <div className="border-t border-gray-100 dark:border-amoled-border pt-3 space-y-2">
                  <p className="text-xs font-semibold text-gray-400 dark:text-gray-600 uppercase tracking-wider">Oppure link pubblico</p>
                  {shareUrl ? (
                    <div className="flex items-center gap-2 bg-gray-50 dark:bg-amoled-elevated rounded-xl p-2">
                      <input readOnly value={shareUrl} onFocus={(e) => e.target.select()} className="flex-1 bg-transparent text-xs font-mono text-gray-700 dark:text-gray-300 outline-none truncate" />
                      <button
                        onClick={async () => { if (await copyText(shareUrl)) { setShareCopied(true); setTimeout(() => setShareCopied(false), 2000) } }}
                        className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${shareCopied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 hover:brightness-110'}`}
                      >
                        <Icon name={shareCopied ? 'check' : 'copy'} className="w-4 h-4" /> {shareCopied ? 'Copiato' : 'Copia'}
                      </button>
                    </div>
                  ) : (
                    <button onClick={createPublicLink} disabled={shareBusy} className="w-full py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50">
                      {shareBusy ? 'Attendere…' : 'Crea link pubblico'}
                    </button>
                  )}
                  <p className="text-[11px] text-gray-400 dark:text-gray-600">
                    Chiunque abbia il link può scaricare. La chiave è nel link (dopo #), mai al server. Revocabile da “Condivisioni”.
                  </p>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}

      {manageShares && manifest && (
        <Modal onClose={() => setManageShares(false)} title="Condivisioni attive" maxWidth="max-w-md">
          <div className="p-4 space-y-2 max-h-[60vh] overflow-y-auto">
            {manifest.shares.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-4">Nessuna condivisione attiva.</p>
            ) : (
              manifest.shares.map((s) => (
                <div key={s.sha} className="flex items-center gap-3 py-2 border-b border-gray-100 dark:border-amoled-border last:border-0">
                  <Icon name="link" className="w-4 h-4 text-gray-400 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{s.name}</p>
                    <p className="text-[11px] text-gray-400 dark:text-gray-600">Creata il {new Date(s.createdAt * 1000).toLocaleDateString('it-IT')}</p>
                  </div>
                  <button onClick={() => void revokeShare(s.sha)} className="px-3 py-1.5 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0">Revoca</button>
                </div>
              ))
            )}
            <p className="text-[11px] text-gray-400 dark:text-gray-600 pt-2">
              La revoca elimina il link (blocca nuove aperture). Chi ha già scaricato il file conserva la sua copia.
            </p>
          </div>
        </Modal>
      )}

      {movePicker && manifest && (
        <Modal onClose={() => setMovePicker(false)} title={`Sposta ${selected.size} file in…`} maxWidth="max-w-sm">
          <div className="p-2 max-h-[60vh] overflow-y-auto">
            {allFolders(manifest).map((path) => (
              <button
                key={path}
                onClick={() => bulkMove(path)}
                className="w-full flex items-center gap-2 text-left px-3 py-2 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated"
              >
                <Icon name={path === '/' ? 'clip' : 'clip'} className="w-4 h-4 text-gray-400" />
                {path === '/' ? 'Home' : path}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {undoable && undoable.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2.5 rounded-xl bg-gray-900 dark:bg-amoled-elevated text-white dark:text-gray-100 shadow-lg text-sm">
          <span>{undoable.length} {undoable.length === 1 ? 'file eliminato' : 'file eliminati'}</span>
          <button onClick={() => void undoDelete()} className="font-semibold text-primary-light dark:text-purple-300 hover:underline">Annulla</button>
        </div>
      )}

      {previewLoading && !preview && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40">
          <div className="w-8 h-8 border-2 border-white border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {preview && (
        <Modal onClose={closePreview} title={preview.entry.name} maxWidth="max-w-3xl">
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-center bg-black/5 dark:bg-black/40 rounded-xl overflow-hidden">
              {preview.kind === 'image' ? (
                <img src={preview.url} alt={preview.entry.name} className="max-h-[70vh] w-auto object-contain" />
              ) : preview.kind === 'video' ? (
                <video src={preview.url} controls autoPlay className="max-h-[70vh] w-full" />
              ) : preview.kind === 'audio' ? (
                <audio src={preview.url} controls autoPlay className="w-full m-6" />
              ) : preview.kind === 'text' ? (
                <pre className="w-full max-h-[70vh] overflow-auto p-4 text-xs font-mono text-left text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words">{preview.text}</pre>
              ) : (
                // `sandbox` senza `allow-same-origin`: il blob: eredita l'origine
                // della pagina, quindi un documento attivo qui dentro girerebbe
                // COME flectos.com. Oggi non è raggiungibile (safeBlobMime lascia
                // passare solo application/pdf), ma la sicurezza dipendeva
                // interamente da un'allowlist in un ALTRO modulo: sarebbe bastato
                // aggiungere image/svg+xml a RASTER_IMAGE per trasformare questa
                // riga in una XSS same-origin. La difesa va anche al sink.
                // `allow-popups` resta per i link interni al PDF.
                <iframe
                  src={preview.url}
                  title={preview.entry.name}
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  className="w-full h-[70vh] bg-white"
                />
              )}
            </div>
            <button
              onClick={() => doDownload(preview.entry)}
              className="w-full py-2.5 rounded-xl bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg text-sm font-medium hover:brightness-110 inline-flex items-center justify-center gap-2"
            >
              <Icon name="download" className="w-4 h-4" /> Scarica
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
