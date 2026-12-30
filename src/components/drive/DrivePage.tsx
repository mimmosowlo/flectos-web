import { useEffect, useRef, useState, type DragEvent } from 'react'
import { copyText } from '../../lib/clipboard'
import { useNavigate } from 'react-router'
import { Icon } from '../ui/Icon'
import { Modal } from '../ui/Modal'
import { PromptModal } from '../ui/PromptModal'
import { ConfirmModal } from '../ui/ConfirmModal'
import { DriveSkeletonGrid } from '../ui/Skeleton'
import { DriveThumb } from './DriveThumb'
import { useDriveStore, MAX_FILE_BYTES } from '../../store/driveStore'
import { useIncomingShareStore } from '../../store/incomingShareStore'
import { useAuthStore } from '../../store/authStore'
import { useContactsStore } from '../../store/contactsStore'
import { useNicknameStore } from '../../store/nicknameStore'
import { resolveDisplayName, shortNpub } from '../../lib/displayName'
import { resolvePubkeyInput } from '../../lib/nostr/nip05'
import { chiusuraDefinitiva, driveAvailable, downloadFileBlob, streamFileToWritable } from '../../lib/drive/driveService'
import { listFolder, searchFiles, normFolder, allFolders, ATTACHMENTS_FOLDER, type DriveEntry } from '../../lib/drive/manifest'
import { useUpgradeStore } from '../../store/upgradeStore'
import { useSettingsStore } from '../../store/settingsStore'
import { useTranslation } from '../../i18n'
import { useMessaggio, type Messaggio } from '../../i18n/messaggio'
import { Trans } from '../../i18n/Trans'

/** I tratti `[[...]]` di `Trans` in questa pagina: il grassetto. */
function Forte({ children }: { children: React.ReactNode }) {
  return <b>{children}</b>
}

/** Il nome del destinatario, evidenziato nell'avviso di invio riuscito. */
function Medio({ children }: { children: React.ReactNode }) {
  return <span className="font-medium">{children}</span>
}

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
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', avif: 'image', heic: 'image',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', ogv: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', oga: 'audio', m4a: 'audio', opus: 'audio', aac: 'audio', flac: 'audio',
  pdf: 'pdf',
  txt: 'text', md: 'text', csv: 'text', log: 'text', json: 'text', xml: 'text', yaml: 'text', yml: 'text',
}

// Come mostrare in anteprima una entry: dal MIME, con fallback sull'estensione del
// nome. null = nessuna anteprima possibile → si scarica. PURA. Esportata per i test.
export function previewKind(entry: DriveEntry): PreviewKind | null {
  const m = entry.mime
  if (m.startsWith('image/') && m !== 'image/svg+xml') return 'image'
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
  const { t, locale } = useTranslation()
  const navigate = useNavigate()
  const { manifest, loaded, loading, loadError, folder, progress, load, setFolder, uploadFiles, remove, rename, move, share, removeMany, moveMany, renameFolder, deleteFolder, undoable, undoDelete, revokeShare, shareToContact, recoverDrive, resetDrive } = useDriveStore()
  const pendingForDrive = useIncomingShareStore((s) => s.pendingForDrive)
  const ownerPubkey = useAuthStore((s) => s.publicKey)
  // Seleziona la MAPPA (riferimento stabile) e deriva la lista: un selettore che
  // ritorna `?? []` creerebbe un nuovo array a ogni render → loop (React #185).
  const contactsMap = useContactsStore((s) => s.contacts)
  const contacts = (ownerPubkey && contactsMap[ownerPubkey]) || EMPTY_CONTACTS
  const getNickname = useNicknameStore((s) => s.getNickname)
  const attachmentRetentionDays = useSettingsStore((s) => s.attachmentRetentionDays)
  const [available] = useState(driveAvailable())
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useMessaggio()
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
  const [shareError, setShareError] = useMessaggio()
  const [preview, setPreview] = useState<{ entry: DriveEntry; url: string; kind: PreviewKind; text?: string } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [dl, setDl] = useState<{ name: string; done: number; total: number } | null>(null)
  const [rowMenu, setRowMenu] = useState<string | null>(null) // id riga col menu "…" aperto (mobile)
  const [recovering, setRecovering] = useState(false)
  const [recoverNote, setRecoverNote] = useMessaggio()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [moveTargets, setMoveTargets] = useState<DriveEntry[] | null>(null)
  const [manageShares, setManageShares] = useState(false)
  const [confirmRevokeShare, setConfirmRevokeShare] = useState<{ sha: string; name: string } | null>(null)
  const [promptState, setPromptState] = useState<
    | { kind: 'rename-file'; entry: DriveEntry }
    | { kind: 'rename-folder'; path: string; name: string }
    | { kind: 'new-folder' }
    | null
  >(null)
  const [sort, setSort] = useState<'name' | 'date' | 'size'>('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [grid, setGrid] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  // Rilascia l'object URL dell'anteprima sia al cambio di file sia allo smontaggio.
  useEffect(() => {
    const url = preview?.url
    return () => { if (url) URL.revokeObjectURL(url) }
  }, [preview])

  useEffect(() => {
    if (available && !loaded) void load()
  }, [available, loaded, load])

  useEffect(() => {
    if (!available || !loaded || !pendingForDrive) return
    const files = useIncomingShareStore.getState().consumeForDrive()
    if (!files || files.length === 0) return
    void doUpload(files)
  }, [available, loaded, pendingForDrive])

  // La selezione si azzera cambiando cartella o entrando/uscendo dalla ricerca.
  useEffect(() => { setSelected(new Set()) }, [folder, query])

  // Se la tab viene nascosta/chiusa, esegue subito la GC differita (anti-orfani).
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') useDriveStore.getState().flushPendingGc() }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [])

  // Chiusura vera della pagina: si rinuncia alle riprese in corso e si liberano i
  // chunk che tenevano da parte. NON su `visibilitychange`: mettere in secondo
  // piano la PWA non è rinunciare all'upload — chi torna deve poter riprendere —
  // mentre la chiusura perde la chiave in memoria, e con essa ogni possibilità di
  // riusare quei chunk, che resterebbero a consumare quota.
  //
  // E nemmeno su OGNI `pagehide`: con `persisted` la pagina va in bfcache e può
  // tornare viva com'era. Vedi `chiusuraDefinitiva`.
  useEffect(() => {
    const onPageHide = (e: PageTransitionEvent) => {
      if (chiusuraDefinitiva(e)) useDriveStore.getState().dropResumeChunks()
    }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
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
    if (selectedEntries.length === 0 || !confirm(t('drive.confirmDeleteFiles', { count: selectedEntries.length }))) return
    await removeMany(selectedEntries)
    clearSel()
  }
  async function bulkDownload() {
    for (const e of selectedEntries) await doDownload(e)
    clearSel()
  }
  async function doMoveTargets(target: string) {
    if (!moveTargets || moveTargets.length === 0) return
    const entries = moveTargets
    setMoveTargets(null)
    if (entries.length === 1) {
      await move(entries[0], target)
    } else {
      await moveMany(entries, target)
    }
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

  /**
   * Il nome VISIBILE di una cartella.
   *
   * `/allegati` è un identificatore di archiviazione, non una frase: è il
   * percorso con cui gli allegati delle chat sono indicizzati nel manifest di
   * ogni utente. Tradurlo o rinominarlo significherebbe migrare i dati di tutti
   * e rompere i rimandi già salvati. Quindi il percorso resta — è una chiave,
   * come i codici dell'API — e cambia solo l'etichetta che si legge.
   *
   * Le altre cartelle non si toccano: il loro nome è scelto dall'utente, e
   * "tradurlo" sarebbe riscrivere i suoi dati.
   */
  const nomeCartella = (segmento: string, percorso: string) =>
    percorso === ATTACHMENTS_FOLDER ? t('drive.folder.attachments') : segmento

  const sortedFiles = [...view.files].sort((a, b) => {
    const r = sort === 'name' ? a.name.localeCompare(b.name) : sort === 'size' ? a.size - b.size : a.createdAt - b.createdAt
    return sortDir === 'asc' ? r : -r
  })

  function doRename(entry: DriveEntry) {
    setPromptState({ kind: 'rename-file', entry })
  }

  // "Conserva nel Drive": sposta l'allegato fuori da /allegati → diventa permanente
  // (la scadenza dipende dalla cartella). Lo mettiamo nella root.
  function doKeep(entry: DriveEntry) {
    void move(entry, '/')
    setNote({ chiave: 'drive.kept', vars: { name: entry.name } })
  }

  function doRenameFolder(path: string, name: string) {
    setPromptState({ kind: 'rename-folder', path, name })
  }
  function doDeleteFolder(path: string, name: string) {
    if (confirm(t('drive.confirmDeleteFolder', { name }))) void deleteFolder(path)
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
    // Descrittori, non frasi: l'esito si compone al RENDER, così cambiando
    // lingua cambia anche un esito d'upload già a schermo. Il pezzo `r.error`
    // arriva dal server e resta testo grezzo: non è nostro e non si traduce.
    const parts: Messaggio[] = []
    if (r.uploaded) parts.push({ chiave: 'drive.uploaded', vars: { count: r.uploaded } })
    if (r.tooLarge.length) parts.push({ chiave: 'drive.tooLarge', vars: { count: r.tooLarge.length, max: Math.round(MAX_FILE_BYTES / 1024 / 1024 / 1024) } })
    if (r.failed) parts.push({ chiave: 'drive.failedUploads', vars: { count: r.failed } })
    // Il retry non ricomincia da capo: è la differenza fra «riprova» e «riprova
    // e ricarica 1,5 GB», e l'utente deve saperlo prima di decidere.
    if (r.resumable) parts.push({ chiave: 'drive.uploadResumable' })
    if (r.quotaHit) parts.push({ chiave: 'drive.quotaFull' })
    if (r.error) parts.push({ testo: `- ${r.error}` })
    setNote(parts.length > 0 ? { parti: parts } : null)
    setBusy(false)
  }

  async function doRecover() {
    setRecovering(true)
    setRecoverNote(null)
    const r = await recoverDrive()
    if (r === 'recovered') setRecoverNote(null)
    else if (r === 'no-key') setRecoverNote({ chiave: 'drive.recoverNoKey' })
    else setRecoverNote({ chiave: 'drive.recoverFailed' })
    setRecovering(false)
  }

  async function doReset() {
    if (!confirm(t('drive.resetConfirm'))) return
    setRecovering(true)
    try {
      await resetDrive()
    } catch {
      setRecoverNote({ chiave: 'drive.resetFailed' })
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
      if (!mountedRef.current) return
      const url = URL.createObjectURL(blob)
      // Il testo lo leggiamo qui e lo mostriamo in un <pre> (niente iframe/CSP).
      const text = kind === 'text' ? (await blob.text()).slice(0, PREVIEW_TEXT_MAX) : undefined
      if (!mountedRef.current) {
        URL.revokeObjectURL(url)
        return
      }
      setPreview({ entry, url, kind, text })
    } catch {
      if (mountedRef.current) setNote({ chiave: 'drive.previewFailed', vars: { name: entry.name } })
    }
    if (mountedRef.current) setPreviewLoading(false)
  }

  function closePreview() {
    setPreview(null)
  }

  function doShare(entry: DriveEntry) {
    setShareEntry(entry)
    setShareUrl(null)
    setShareCopied(false)
    setShareNpub('')
    setShareSentTo(null)
    setShareError(null)
  }

  async function createPublicLink() {
    if (!shareEntry) return
    setShareBusy(true)
    setShareError(null)
    try {
      setShareUrl(await share(shareEntry))
    } catch {
      setShareError({ chiave: 'drive.linkFailed', vars: { name: shareEntry.name } })
    }
    setShareBusy(false)
  }

  async function sendShareTo(pubkey: string, label: string) {
    if (!shareEntry) return
    setShareBusy(true)
    setShareError(null)
    try {
      await shareToContact(shareEntry, pubkey)
      setShareSentTo(label)
    } catch {
      setShareError({ chiave: 'drive.sendFailed', vars: { name: label } })
    }
    setShareBusy(false)
  }

  // Accetta npub, pubkey hex O identificativo NIP-05 (nome@dominio): riusa il
  // resolver unificato di chat/gruppi. Per il NIP-05 mostra l'indirizzo come label.
  async function sendToRecipient() {
    const v = shareNpub.trim()
    if (!v) return
    setShareBusy(true)
    setShareError(null)
    const res = await resolvePubkeyInput(v)
    setShareBusy(false)
    if (!res.ok) {
      setShareError(res.reason === 'nip05_not_found'
        ? { chiave: 'drive.nip05NotFound' }
        : { chiave: 'drive.invalidRecipient' })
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
      setNote({ chiave: 'drive.tooLargeForBrowser', vars: { name: entry.name, size: Math.round(entry.size / 1024 / 1024 / 1024) } })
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
      setNote({ chiave: 'drive.downloadFailed', vars: { name: entry.name } })
    } finally {
      setDl(null)
    }
  }

  return (
    <main
      className="flex flex-col h-full bg-gray-50 dark:bg-amoled-bg dark:text-gray-100"
      // Safe-area iOS (vedi ChatLayout): tiene header e azioni sotto lo status bar.
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      {/* header */}
      <div className="flex items-center gap-2 px-4 h-14 border-b border-gray-200 dark:border-amoled-border shrink-0">
        <button onClick={() => navigate('/')} aria-label={t('drive.backToChats')} className="w-10 h-10 sm:w-8 sm:h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated">
          <Icon name="back" className="w-5 h-5" />
        </button>
        <h1 className="font-semibold text-sm text-gray-900 dark:text-gray-100">{t('drive.title')}</h1>
        <div className="flex-1" />
        <button
          onClick={() => setPromptState({ kind: 'new-folder' })}
          className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm border border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated"
        >
          {t('drive.newFolder')}
        </button>
        <button
          onClick={() => fileInput.current?.click()}
          disabled={!available || busy || !!loadError}
          className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm font-medium bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg hover:brightness-110 press-scale shadow-violet-sm disabled:opacity-60"
        >
          {busy ? t('drive.uploading') : t('drive.uploadFiles')}
        </button>
        <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { doUpload([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>

      {/* breadcrumb + ricerca. Su mobile due righe: sopra la breadcrumb a tutta
          larghezza, sotto ricerca + ordinamento. A 390px su una riga sola la
          breadcrumb veniva schiacciata e «Home» finiva sotto il menu. Da sm in su
          resta una riga, come prima. */}
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-4 py-2 shrink-0">
        <div className="flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 min-w-0 basis-full sm:basis-auto flex-1">
          {searching ? (
            <span className="text-gray-500 dark:text-gray-400 truncate">{t('drive.searchResults', { query: query.trim() })}</span>
          ) : (
            <>
              <button
                onClick={() => setFolder('/')}
                onDragOver={(e) => onFolderDragOver(e, '/')}
                onDragLeave={() => setDropFolder(null)}
                onDrop={(e) => onFolderDrop(e, '/')}
                className={`shrink-0 rounded px-1 touch:min-h-11 touch:px-2 hover:text-gray-800 dark:hover:text-gray-200 ${dropFolder === '/' ? 'bg-primary/10 dark:bg-purple-500/20 ring-1 ring-primary/40' : ''}`}
              >
                {t('drive.home')}
              </button>
              {crumbs.map((c, i) => {
                const path = '/' + crumbs.slice(0, i + 1).join('/')
                return (
                  <span key={i} className="flex items-center gap-1 min-w-0">
                    <span aria-hidden="true" className="text-gray-300 dark:text-gray-600">/</span>
                    <button
                      onClick={() => setFolder(path)}
                      onDragOver={(e) => onFolderDragOver(e, path)}
                      onDragLeave={() => setDropFolder(null)}
                      onDrop={(e) => onFolderDrop(e, path)}
                      className={`rounded px-1 touch:min-h-11 touch:px-2 truncate hover:text-gray-800 dark:hover:text-gray-200 ${dropFolder === path ? 'bg-primary/10 dark:bg-purple-500/20 ring-1 ring-primary/40' : ''}`}
                    >
                      {nomeCartella(c, path)}
                    </button>
                  </span>
                )
              })}
            </>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0 order-3 sm:order-2">
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as 'name' | 'date' | 'size')}
            aria-label={t('drive.sortBy')}
            className="h-10 sm:h-auto touch:h-11 py-1.5 px-2 rounded-lg text-sm border border-gray-200 dark:border-amoled-border bg-white dark:bg-amoled-surface text-gray-600 dark:text-gray-300"
            title={t('drive.sortBy')}
          >
            <option value="name">{t('drive.sort.name')}</option>
            <option value="date">{t('drive.sort.date')}</option>
            <option value="size">{t('drive.sort.size')}</option>
          </select>
          <button
            onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            aria-label={t('drive.sortDirection')}
            className="w-10 h-10 sm:w-8 sm:h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-amoled-border hover:bg-gray-100 dark:hover:bg-amoled-elevated"
          >
            <Icon name="chevronDown" className={`w-4 h-4 ${sortDir === 'asc' ? 'rotate-180' : ''}`} />
          </button>
          <button
            onClick={() => setGrid((g) => !g)}
            aria-label={grid ? t('drive.viewList') : t('drive.viewGrid')}
            className={`w-10 h-10 sm:w-8 sm:h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center border border-gray-200 dark:border-amoled-border hover:bg-gray-100 dark:hover:bg-amoled-elevated ${grid ? 'text-primary dark:text-purple-300' : 'text-gray-500 dark:text-gray-400'}`}
          >
            <Icon name="image" className="w-4 h-4" />
          </button>
        </div>
        <div className="relative flex-1 min-w-[140px] sm:min-w-0 sm:flex-none order-2 sm:order-3">
          <Icon name="search" className="w-4 h-4 absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('drive.searchFiles')}
            aria-label={t('drive.searchFiles')}
            className="w-full sm:w-32 h-10 sm:h-auto touch:h-11 pl-7 pr-2 py-1.5 rounded-lg text-sm border border-gray-200 dark:border-amoled-border bg-transparent text-gray-800 dark:text-gray-200"
          />
        </div>
      </div>

      {selected.size > 0 && (
        <div className="motion-banner-in flex items-center gap-1 px-4 py-2 bg-obsidian-tint/80 dark:bg-purple-500/10 border-y border-obsidian-line dark:border-purple-500/20 shrink-0">
          <span className="text-sm font-medium text-primary dark:text-purple-300">{t('drive.selected', { count: selected.size })}</span>
          <div className="flex-1" />
          <button onClick={() => setMoveTargets(selectedEntries)} className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-amoled-elevated press-scale transition-colors">{t('drive.move')}</button>
          <button onClick={bulkDownload} className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-amoled-elevated press-scale transition-colors">{t('drive.download')}</button>
          <button onClick={bulkDelete} className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-500/10 press-scale transition-colors">{t('drive.delete')}</button>
          <button onClick={clearSel} aria-label={t('drive.clearSelection')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-white/60 dark:hover:bg-amoled-elevated press-scale transition-colors"><Icon name="close" className="w-4 h-4" /></button>
        </div>
      )}

      {note && <p className="px-4 pb-1 text-xs text-amber-600 dark:text-amber-400 shrink-0">{note}</p>}

      {progress && (
        <div className="px-4 pb-2 shrink-0">
          <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400 mb-1">
            <span className="truncate">
              {progress.count > 1
                ? t('drive.uploadingNamedProgress', { name: progress.name, index: progress.index, count: progress.count })
                : t('drive.uploadingNamed', { name: progress.name })}
              {progress.waitingSec !== undefined && ' ' + t('drive.uploadWaiting', { sec: progress.waitingSec })}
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
            <span className="truncate">{t('drive.downloadingNamed', { name: dl.name })}</span>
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
        className="relative flex-1 min-h-0 flex flex-col"
      >
        {drag && (
          <div className="motion-backdrop-in absolute inset-0 z-30 flex items-center justify-center bg-primary/10 dark:bg-primary/20 backdrop-blur-[2px] border-2 border-dashed border-primary rounded-2xl m-3 pointer-events-none">
            <div className="motion-pop-in inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-amoled-surface border border-obsidian-line dark:border-purple-500/30 shadow-modal-light dark:shadow-modal-dark text-sm font-medium text-primary dark:text-purple-300">
              <Icon name="clip" className="w-5 h-5" />
              <span>{t('drive.dropHint')}</span>
            </div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-4 pb-6">
        {!available ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-2">
            <p className="text-sm text-gray-600 dark:text-gray-400">{t('drive.unavailable')}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('drive.unavailableHint')}</p>
          </div>
        ) : loading && !loaded ? (
          <div role="status" className="max-w-4xl mx-auto mt-4">
            <DriveSkeletonGrid count={8} />
            <span className="sr-only">{t('ui.loading')}</span>
          </div>
        ) : loadError ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center mx-auto text-amber-600 dark:text-amber-400">
              <Icon name="alert" className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{t('drive.indexNotLoaded')}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {loadError === 'unreachable'
                ? t('drive.errorUnreachable')
                : t('drive.errorNotReadable')}
              {' '}<Trans k="drive.readOnly" code={Forte} />
            </p>
            {recoverNote && <p className="text-xs text-amber-600 dark:text-amber-400">{recoverNote}</p>}
            <div className="flex flex-col gap-2 pt-1">
              {loadError === 'invalid' && (
                <button onClick={doRecover} disabled={recovering} className="px-4 py-2 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60">
                  <Icon name="key" className="w-4 h-4" /> {recovering ? t('drive.wait') : t('drive.retryRecovery')}
                </button>
              )}
              <button onClick={() => void load()} disabled={recovering} className="px-4 py-2 rounded-xl border border-gray-200 dark:border-amoled-border text-sm font-medium text-gray-700 dark:text-gray-300 inline-flex items-center justify-center gap-2 disabled:opacity-60">
                <Icon name="refresh" className="w-4 h-4" /> {t('drive.retry')}
              </button>
              <button onClick={doReset} disabled={recovering} className="px-4 py-2 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center justify-center gap-2 disabled:opacity-60">
                <Icon name="trash" className="w-4 h-4" /> {t('drive.resetDrive')}
              </button>
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 pt-1">
              <Trans k="drive.loginMethodHint" code={Forte} />
            </p>
          </div>
        ) : view.files.length === 0 && view.subfolders.length === 0 ? (
          <div className="max-w-md mx-auto mt-16 text-center space-y-1">
            {!searching && (
              <img
                src="/app/empty-drive-3d.webp"
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="w-28 h-28 mx-auto mb-3 object-contain landing-float"
              />
            )}
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {searching ? t('chat.search.noResults', { query: query.trim() }) : t('drive.folderEmpty')}
            </p>
            {!searching && <p className="text-xs text-gray-500 dark:text-gray-400">{t('drive.dropHint')}</p>}
          </div>
        ) : grid ? (
          <div className="max-w-4xl mx-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {view.subfolders.map((sf) => {
              const path = normFolder(`${folder === '/' ? '' : folder}/${sf}`)
              const isAtt = path === ATTACHMENTS_FOLDER
              const menuKey = `folder:${path}`
              return (
                <div key={sf} className="relative group">
                  <button
                    onClick={() => setFolder(path)}
                    onDragOver={(e) => onFolderDragOver(e, path)}
                    onDragLeave={() => setDropFolder(null)}
                    onDrop={(e) => onFolderDrop(e, path)}
                    className={`w-full flex flex-col items-center justify-center gap-2 p-3 rounded-xl border aspect-square transition-[transform,border-color,box-shadow,background-color] duration-200 ease-out-expo ${dropFolder === path ? 'border-primary bg-primary/10 dark:bg-purple-500/20' : 'border-obsidian-line/70 dark:border-amoled-border hover:border-primary/40 dark:hover:border-purple-400/35 hover:-translate-y-0.5 hover:shadow-modal-light dark:hover:shadow-modal-dark hover:bg-gray-50 dark:hover:bg-amoled-elevated'}`}
                  >
                    <span className="w-12 h-12 rounded-xl bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 flex items-center justify-center text-lg font-bold">
                      {isAtt ? <Icon name="clip" className="w-6 h-6" /> : '/'}
                    </span>
                    <span className="text-xs text-gray-700 dark:text-gray-300 truncate w-full text-center">{nomeCartella(sf, path)}</span>
                  </button>
                  {!isAtt && (
                    <>
                      <button
                        onClick={(e) => { e.stopPropagation(); setRowMenu(rowMenu === menuKey ? null : menuKey) }}
                        aria-label={t('drive.actions')}
                        aria-expanded={rowMenu === menuKey}
                        className="absolute top-1.5 right-1.5 w-7 h-7 touch:before:absolute touch:before:-inset-2 touch:before:content-[''] rounded-md bg-white/85 dark:bg-black/60 text-gray-500 dark:text-gray-300 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 touch:opacity-100 hover:bg-white dark:hover:bg-amoled-elevated"
                      >
                        <Icon name="dots" className="w-4 h-4" />
                      </button>
                      {rowMenu === menuKey && (
                        <div className="motion-popover-in origin-top-right absolute right-1.5 top-9 z-20 min-w-[10rem] bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-1">
                          <button onClick={() => { setRowMenu(null); doRenameFolder(path, sf) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                            <Icon name="edit" className="w-4 h-4 text-gray-400" /> {t('drive.renameFolder')}
                          </button>
                          <button onClick={() => { setRowMenu(null); doDeleteFolder(path, sf) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-500/10">
                            <Icon name="trash" className="w-4 h-4" /> {t('drive.deleteFolder')}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )
            })}
            {sortedFiles.map((f) => (
              <div
                key={f.id}
                draggable={!searching}
                onDragStart={(e) => { e.dataTransfer.setData('text/plain', f.id); e.dataTransfer.effectAllowed = 'move'; setDragId(f.id) }}
                onDragEnd={() => { setDragId(null); setDropFolder(null) }}
                className={`relative flex flex-col rounded-xl border group transition-[transform,border-color,box-shadow] duration-200 ease-out-expo ${selected.has(f.id) ? 'border-primary ring-1 ring-primary/40' : 'border-obsidian-line/70 dark:border-amoled-border hover:border-primary/40 dark:hover:border-purple-400/35 hover:-translate-y-0.5 hover:shadow-modal-light dark:hover:shadow-modal-dark'} ${dragId === f.id ? 'opacity-40' : ''}`}
              >
                <button
                  onClick={() => (isPreviewable(f) ? doPreview(f) : doDownload(f))}
                  className="aspect-square rounded-t-xl bg-gray-50 dark:bg-amoled-bg flex items-center justify-center overflow-hidden"
                >
                  <DriveThumb entry={f} />
                </button>
                <div className="p-2 min-w-0">
                  <p className="text-xs text-gray-800 dark:text-gray-200 truncate">{f.name}</p>
                  {f.origin === 'chat' && f.chat && !f.chat.key && (
                    <p className="text-[10px] text-red-600 dark:text-red-400">{t('drive.notEncrypted')}</p>
                  )}
                  {(() => {
                    const d = attachmentDaysLeft(f, attachmentRetentionDays)
                    if (d != null) return (
                      <p className={`text-[10px] ${d <= 30 ? 'text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400'}`}>
                        {d <= 0 ? t('drive.expiring') : t('drive.expiresIn', { count: d })}
                      </p>
                    )
                    return <p className="text-[10px] text-gray-500 dark:text-gray-400">{fmtBytes(f.size)}</p>
                  })()}
                </div>
                <button
                  onClick={() => toggleSel(f.id)}
                  aria-label={selected.has(f.id) ? t('drive.deselect') : t('drive.select')}
                  className={`absolute top-1.5 left-1.5 w-5 h-5 touch:before:absolute touch:before:-inset-3 touch:before:content-[''] rounded border flex items-center justify-center ${selected.has(f.id) ? 'bg-primary border-primary text-white dark:bg-purple-500 dark:border-purple-500' : 'bg-white/80 dark:bg-black/50 border-gray-300 dark:border-amoled-border text-transparent'}`}
                >
                  <Icon name="check" className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); setRowMenu(rowMenu === f.id ? null : f.id) }}
                  aria-label={t('drive.actions')}
                  aria-expanded={rowMenu === f.id}
                  className="absolute top-1.5 right-1.5 w-7 h-7 touch:before:absolute touch:before:-inset-2 touch:before:content-[''] rounded-md bg-white/85 dark:bg-black/60 text-gray-500 dark:text-gray-300 flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 touch:opacity-100 hover:bg-white dark:hover:bg-amoled-elevated"
                >
                  <Icon name="dots" className="w-4 h-4" />
                </button>
                {rowMenu === f.id && (
                  <div className="motion-popover-in origin-top-right absolute right-1.5 top-9 z-20 min-w-[10rem] bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-1">
                    {isPreviewable(f) && (
                      <button onClick={() => { setRowMenu(null); doPreview(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="eye" className="w-4 h-4 text-gray-400" /> {t('drive.preview')}
                      </button>
                    )}
                    {f.origin === 'chat' && f.folder === ATTACHMENTS_FOLDER && (
                      <button onClick={() => { setRowMenu(null); doKeep(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-primary dark:text-purple-300 hover:bg-primary/10">
                        <Icon name="star" className="w-4 h-4" /> {t('drive.keepInDrive')}
                      </button>
                    )}
                    <button onClick={() => { setRowMenu(null); doShare(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                      <Icon name="link" className="w-4 h-4 text-gray-400" /> {t('drive.share')}
                    </button>
                    <button onClick={() => { setRowMenu(null); doDownload(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                      <Icon name="download" className="w-4 h-4 text-gray-400" /> {t('drive.download')}
                    </button>
                    <button onClick={() => { setRowMenu(null); doRename(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                      <Icon name="edit" className="w-4 h-4 text-gray-400" /> {t('drive.rename')}
                    </button>
                    <button onClick={() => { setRowMenu(null); setMoveTargets([f]) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                      <Icon name="forward" className="w-4 h-4 text-gray-400" /> {t('drive.move')}
                    </button>
                    <button onClick={() => { setRowMenu(null); if (confirm(t('drive.confirmDeleteFile', { name: f.name }))) void remove(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-500/10">
                      <Icon name="trash" className="w-4 h-4" /> {t('drive.delete')}
                    </button>
                  </div>
                )}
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
                      <span className="block text-sm text-gray-800 dark:text-gray-200 truncate">{nomeCartella(sf, path)}</span>
                      {isAtt && (
                        <span className="block text-[11px] text-gray-500 dark:text-gray-400 truncate">
                          {attachmentRetentionDays > 0 ? t('drive.retentionDays', { count: attachmentRetentionDays }) : t('drive.noExpiry')}
                        </span>
                      )}
                    </span>
                  </button>
                  {/* /allegati è una cartella di sistema: non si rinomina né elimina. */}
                  {!isAtt && (
                    <>
                      <button onClick={() => doRenameFolder(path, sf)} aria-label={t('drive.renameFolder')} className="w-9 h-9 sm:w-8 sm:h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 touch:opacity-100 hover:bg-gray-200 dark:hover:bg-amoled-muted hover:text-gray-700 dark:hover:text-gray-300">
                        <Icon name="edit" className="w-4 h-4" />
                      </button>
                      <button onClick={() => doDeleteFolder(path, sf)} aria-label={t('drive.deleteFolder')} className="w-9 h-9 sm:w-8 sm:h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100 touch:opacity-100 hover:bg-red-500/10 hover:text-red-500">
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
                  aria-label={selected.has(f.id) ? t('drive.deselect') : t('drive.select')}
                  className={`relative w-5 h-5 shrink-0 touch:before:absolute touch:before:-inset-3 touch:before:content-[''] rounded border flex items-center justify-center transition-colors ${selected.has(f.id) ? 'bg-primary border-primary text-white dark:bg-purple-500 dark:border-purple-500' : 'border-gray-300 dark:border-amoled-border text-transparent hover:border-primary'}`}
                >
                  <Icon name="check" className="w-3.5 h-3.5" />
                </button>
                <span className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-amoled-elevated text-gray-400 flex items-center justify-center">
                  <Icon name={f.mime.startsWith('image/') ? 'image' : f.mime.startsWith('video/') ? 'video' : f.mime.startsWith('audio/') ? 'music' : 'clip'} className="w-4 h-4" />
                </span>
                <button
                  onClick={() => (isPreviewable(f) ? doPreview(f) : doDownload(f))}
                  className="flex-1 min-w-0 text-left"
                  title={isPreviewable(f) ? t('drive.preview') : t('drive.download')}
                >
                  <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{f.name}</p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate flex items-center gap-1.5">
                    {f.size > 0 && <span>{fmtBytes(f.size)}</span>}
                    {searching && f.folder !== '/' && <span>· {f.folder}</span>}
                    {f.origin === 'chat' && f.chat && !f.chat.key && (
                      <span className="px-1.5 py-0.5 rounded-full whitespace-nowrap bg-red-500/15 text-red-600 dark:text-red-400">{t('drive.notEncrypted')}</span>
                    )}
                    {(() => {
                      const d = attachmentDaysLeft(f, attachmentRetentionDays)
                      if (d == null) return null
                      return (
                        <span className={`px-1.5 py-0.5 rounded-full whitespace-nowrap ${d <= 30 ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-gray-500/10 text-gray-500 dark:text-gray-400'}`}>
                          {d <= 0 ? t('drive.expiring') : t('drive.expiresIn', { count: d })}
                        </span>
                      )
                    })()}
                  </p>
                </button>
                {/* Azioni: inline su desktop, in un menu "…" su mobile (riga meno affollata) */}
                <div className="hidden sm:flex items-center">
                  {isPreviewable(f) && (
                    <button onClick={() => doPreview(f)} aria-label={t('drive.preview')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                      <Icon name="eye" className="w-4 h-4" />
                    </button>
                  )}
                  {f.origin === 'chat' && f.folder === ATTACHMENTS_FOLDER && (
                    <button onClick={() => doKeep(f)} aria-label={t('drive.keepInDrive')} title={t('drive.keepInDriveHint')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-primary/10 hover:text-primary dark:hover:text-purple-300">
                      <Icon name="star" className="w-4 h-4" />
                    </button>
                  )}
                  <button onClick={() => doShare(f)} aria-label={t('drive.share')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="link" className="w-4 h-4" />
                  </button>
                  <button onClick={() => doRename(f)} aria-label={t('drive.rename')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="edit" className="w-4 h-4" />
                  </button>
                  <button onClick={() => setMoveTargets([f])} aria-label={t('drive.move')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="forward" className="w-4 h-4" />
                  </button>
                  <button onClick={() => doDownload(f)} aria-label={t('drive.download')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated hover:text-gray-700 dark:hover:text-gray-300">
                    <Icon name="download" className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => { if (confirm(t('drive.confirmDeleteFile', { name: f.name }))) void remove(f) }}
                    aria-label={t('drive.delete')}
                    className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-red-500/10 hover:text-red-500"
                  >
                    <Icon name="trash" className="w-4 h-4" />
                  </button>
                </div>
                <div className="relative sm:hidden shrink-0">
                  <button onClick={(e) => { e.stopPropagation(); setRowMenu(rowMenu === f.id ? null : f.id) }} aria-label={t('drive.actions')} className="w-8 h-8 touch:w-11 touch:h-11 rounded-lg flex items-center justify-center text-gray-400 hover:bg-gray-100 dark:hover:bg-amoled-elevated">
                    <Icon name="dots" className="w-4 h-4" />
                  </button>
                  {rowMenu === f.id && (
                    <div className="motion-popover-in origin-top-right absolute right-0 top-full mt-1 z-20 min-w-[9rem] bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-1">
                      {isPreviewable(f) && (
                        <button onClick={() => { setRowMenu(null); doPreview(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                          <Icon name="eye" className="w-4 h-4 text-gray-400" /> {t('drive.preview')}
                        </button>
                      )}
                      {f.origin === 'chat' && f.folder === ATTACHMENTS_FOLDER && (
                        <button onClick={() => { setRowMenu(null); doKeep(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-primary dark:text-purple-300 hover:bg-primary/10">
                          <Icon name="star" className="w-4 h-4" /> {t('drive.keepInDrive')}
                        </button>
                      )}
                      <button onClick={() => { setRowMenu(null); doShare(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="link" className="w-4 h-4 text-gray-400" /> {t('drive.share')}
                      </button>
                      <button onClick={() => { setRowMenu(null); doDownload(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="download" className="w-4 h-4 text-gray-400" /> {t('drive.download')}
                      </button>
                      <button onClick={() => { setRowMenu(null); doRename(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="edit" className="w-4 h-4 text-gray-400" /> {t('drive.rename')}
                      </button>
                      <button onClick={() => { setRowMenu(null); setMoveTargets([f]) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-bg">
                        <Icon name="forward" className="w-4 h-4 text-gray-400" /> {t('drive.move')}
                      </button>
                      <button onClick={() => { setRowMenu(null); if (confirm(t('drive.confirmDeleteFile', { name: f.name }))) void remove(f) }} className="w-full flex items-center gap-2.5 px-3 py-2 touch:min-h-11 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-500/10">
                        <Icon name="trash" className="w-4 h-4" /> {t('drive.delete')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>

      {/* footer: spazio + condivisioni */}
      {available && (
        <div
          className="px-4 py-2 border-t border-gray-100 dark:border-amoled-border shrink-0 flex items-center justify-center gap-4"
          style={{ paddingBottom: 'calc(0.5rem + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))' }}
        >
          <button onClick={() => useUpgradeStore.getState().show()} className="touch:min-h-11 touch:px-2 text-xs text-primary dark:text-purple-300 hover:underline">
            {t('drive.upgradeStorage')}
          </button>
          {manifest && manifest.shares.length > 0 && (
            <button onClick={() => setManageShares(true)} className="touch:min-h-11 touch:px-2 text-xs text-gray-500 dark:text-gray-400 hover:underline inline-flex items-center gap-1">
              <Icon name="link" className="w-3.5 h-3.5" /> {t('drive.activeShares', { count: manifest.shares.length })}
            </button>
          )}
        </div>
      )}

      {shareEntry && (
        <Modal onClose={() => setShareEntry(null)} title={t('drive.shareTitle', { name: shareEntry.name })} maxWidth="max-w-md">
          <div className="p-5 space-y-4">
            {shareSentTo ? (
              <div className="text-center py-4 space-y-3">
                <div className="w-12 h-12 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto text-green-600 dark:text-green-400">
                  <Icon name="check" className="w-6 h-6" />
                </div>
                <p className="text-sm text-gray-700 dark:text-gray-300"><Trans k="drive.sentTo" vars={{ name: shareSentTo }} code={Medio} /></p>
                <button onClick={() => setShareEntry(null)} className="w-full py-2.5 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium">{t('drive.done')}</button>
              </div>
            ) : (
              <>
                {/* Invia a un contatto (gift-wrap NIP-17) */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{t('drive.sendToContact')}</p>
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
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('drive.noContacts')}</p>
                  )}
                  <div className="flex gap-2">
                    <input
                      value={shareNpub}
                      onChange={(e) => setShareNpub(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') void sendToRecipient() }}
                      placeholder={t('drive.recipientPlaceholder')}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="flex-1 py-1.5 px-2 rounded-lg text-sm border border-gray-200 dark:border-amoled-border bg-transparent text-gray-800 dark:text-gray-200"
                    />
                    <button onClick={() => void sendToRecipient()} disabled={shareBusy || !shareNpub.trim()} className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm font-medium bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 disabled:opacity-50">{t('drive.send')}</button>
                  </div>
                </div>

                {/* Oppure link pubblico */}
                <div className="border-t border-gray-100 dark:border-amoled-border pt-3 space-y-2">
                  <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">{t('drive.orPublicLink')}</p>
                  {shareUrl ? (
                    <div className="flex items-center gap-2 bg-gray-50 dark:bg-amoled-elevated rounded-xl p-2">
                      <input readOnly value={shareUrl} onFocus={(e) => e.target.select()} className="flex-1 bg-transparent text-xs font-mono text-gray-700 dark:text-gray-300 outline-none truncate" />
                      <button
                        onClick={async () => { if (await copyText(shareUrl)) { setShareCopied(true); setTimeout(() => setShareCopied(false), 2000) } }}
                        className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${shareCopied ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300' : 'bg-primary/10 dark:bg-purple-500/10 text-primary dark:text-purple-300 hover:brightness-110'}`}
                      >
                        <Icon name={shareCopied ? 'check' : 'copy'} className="w-4 h-4" /> {shareCopied ? t('drive.copied') : t('drive.copy')}
                      </button>
                    </div>
                  ) : (
                    <button onClick={createPublicLink} disabled={shareBusy} className="w-full py-2 touch:min-h-11 rounded-xl border border-gray-200 dark:border-amoled-border text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-amoled-elevated disabled:opacity-50">
                      {shareBusy ? t('drive.wait') : t('drive.createPublicLink')}
                    </button>
                  )}
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    {t('drive.publicLinkHint')}
                  </p>
                </div>
                {shareError && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400">{shareError}</p>
                )}
              </>
            )}
          </div>
        </Modal>
      )}

      {manageShares && manifest && (
        <Modal onClose={() => setManageShares(false)} title={t('drive.sharesTitle')} maxWidth="max-w-md">
          <div className="p-4 space-y-2 max-h-[60vh] overflow-y-auto">
            {manifest.shares.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-4">{t('drive.noActiveShares')}</p>
            ) : (
              manifest.shares.map((s) => (
                <div key={s.sha} className="flex items-center gap-3 py-2 border-b border-gray-100 dark:border-amoled-border last:border-0">
                  <Icon name="link" className="w-4 h-4 text-gray-400 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-800 dark:text-gray-200 truncate">{s.name}</p>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">{t('drive.createdOn', { date: new Date(s.createdAt * 1000).toLocaleDateString(locale) })}</p>
                  </div>
                  <button onClick={() => setConfirmRevokeShare({ sha: s.sha, name: s.name })} className="px-3 py-1.5 touch:min-h-11 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-500/10 shrink-0">{t('drive.revoke')}</button>
                </div>
              ))
            )}
            <p className="text-[11px] text-gray-500 dark:text-gray-400 pt-2">
              {t('drive.revokeHint')}
            </p>
          </div>
        </Modal>
      )}

      {moveTargets && moveTargets.length > 0 && manifest && (
        <Modal onClose={() => setMoveTargets(null)} title={t('drive.moveTitle', { count: moveTargets.length })} maxWidth="max-w-sm">
          <div className="p-2 max-h-[60vh] overflow-y-auto">
            {allFolders(manifest).map((path) => (
              <button
                key={path}
                onClick={() => doMoveTargets(path)}
                className="w-full flex items-center gap-2 text-left px-3 py-2 rounded-lg text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated"
              >
                <Icon name="clip" className="w-4 h-4 text-gray-400" />
                {path === '/' ? t('drive.home') : path}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {undoable && undoable.length > 0 && (
        <div
          className="motion-bottom-toast-in fixed left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-amoled-surface/95 backdrop-blur-md border border-purple-500/25 text-white dark:text-gray-100 shadow-modal-dark text-sm"
          style={{ bottom: 'calc(1.5rem + var(--safe-bottom, env(safe-area-inset-bottom, 0px)))' }}
        >
          <span>{t('drive.undoDeleted', { count: undoable.length })}</span>
          <button onClick={() => void undoDelete()} className="font-semibold text-purple-300 hover:underline">{t('drive.undo')}</button>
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
                <img src={preview.url} alt={preview.entry.name} className="max-h-[70dvh] w-auto object-contain" />
              ) : preview.kind === 'video' ? (
                <video src={preview.url} controls autoPlay playsInline className="max-h-[70dvh] w-full" />
              ) : preview.kind === 'audio' ? (
                <audio src={preview.url} controls autoPlay className="w-full m-6" />
              ) : preview.kind === 'text' ? (
                <pre className="w-full max-h-[70dvh] overflow-auto p-4 text-xs font-mono text-left text-gray-800 dark:text-gray-200 whitespace-pre-wrap break-words">{preview.text}</pre>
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
                  className="w-full h-[70dvh] bg-white"
                />
              )}
            </div>
            <button
              onClick={() => doDownload(preview.entry)}
              className="w-full py-2.5 touch:min-h-11 rounded-xl bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg text-sm font-medium hover:brightness-110 inline-flex items-center justify-center gap-2"
            >
              <Icon name="download" className="w-4 h-4" /> {t('drive.download')}
            </button>
          </div>
        </Modal>
      )}

      {promptState && (
        <PromptModal
          title={
            promptState.kind === 'rename-file'
              ? t('drive.promptNewName')
              : promptState.kind === 'rename-folder'
                ? t('drive.promptNewFolderName')
                : t('drive.promptFolderName')
          }
          initialValue={
            promptState.kind === 'rename-file'
              ? promptState.entry.name
              : promptState.kind === 'rename-folder'
                ? promptState.name
                : ''
          }
          confirmLabel={t('desktop.common.save')}
          cancelLabel={t('desktop.common.cancel')}
          onClose={() => setPromptState(null)}
          onSubmit={(value) => {
            const cur = promptState
            setPromptState(null)
            if (cur.kind === 'rename-file') {
              if (value !== cur.entry.name) void rename(cur.entry, value)
            } else if (cur.kind === 'rename-folder') {
              if (value !== cur.name) void renameFolder(cur.path, value)
            } else {
              const cleaned = value.replace(/^\/+|\/+$/g, '')
              if (cleaned) setFolder(`${folder === '/' ? '' : folder}/${cleaned}`)
            }
          }}
        />
      )}
      {confirmRevokeShare && (
        <ConfirmModal
          title={t('ui.confirm.revokeShare.title')}
          body={t('ui.confirm.revokeShare.body', { name: confirmRevokeShare.name })}
          confirmLabel={t('ui.confirm.revokeShare.action')}
          cancelLabel={t('ui.confirm.cancel')}
          onConfirm={() => {
            const sha = confirmRevokeShare.sha
            setConfirmRevokeShare(null)
            void revokeShare(sha)
          }}
          onCancel={() => setConfirmRevokeShare(null)}
        />
      )}
    </main>
  )
}
