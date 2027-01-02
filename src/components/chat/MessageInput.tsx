import { useUpgradeStore } from '../../store/upgradeStore'
import { useState, useRef, useEffect, useMemo } from 'react'
import {
  applyMentionSelection,
  filterMentionCandidates,
  findActiveMentionQuery,
  type MentionCandidate,
} from '../../lib/chat/mentions'
import { Icon } from '../ui/Icon'
import { VoiceRecorder } from './VoiceRecorder'
import { LocationShareModal } from './LocationShareModal'
import { AttachmentPreviewModal } from './AttachmentPreviewModal'
import { uploadFileAny } from '../../lib/nostr/nip96'
import { uploadBlobBlossomWithRetry, mirrorBlobBlossom, BlossomUploadError } from '../../lib/nostr/blossom'
import {
  encryptFileForUpload,
  classifyMediaType,
  AttachmentTooLargeError,
  MAX_ATTACHMENT_BYTES,
} from '../../lib/media/mediaCrypto'
import { prepareImageForUpload, shouldCompressImage } from '../../lib/media/compressImage'
import type { FileMeta } from '../../lib/nostr/nip17'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useSettingsStore } from '../../store/settingsStore'
import { useIncomingShareStore } from '../../store/incomingShareStore'
import type { DecryptedMessage } from '../../types/nostr'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore, type Messaggio } from '../../i18n/messaggio'
import { readDraft, readSessionDraft, shouldFlushDraft, writeDraft } from '../../lib/chat/drafts'
import { getDbKey } from '../../lib/crypto/keys'
import { registerRehydrate } from '../../lib/crypto/dbKeyEvents'

interface Props {
  onSend: (text: string) => void
  /** `meta` presente = file cifrato E2E prima dell'upload (kind:15). */
  onSendMedia?: (url: string, mediaType: 'image' | 'audio' | 'video' | 'file', meta?: FileMeta) => void
  /** true (DM): il file viene cifrato AES-GCM PRIMA dell'upload NIP-96;
   *  il server vede solo ciphertext. false/assente (gruppi legacy): upload in
   *  chiaro come prima, i destinatari di gruppo non ricevono la chiave. */
  encryptMedia?: boolean
  /** Invio posizione: content = etichetta + geo: URI (già troncato alla precisione). */
  onSendLocation?: (content: string) => void
  disabled?: boolean
  storageKey?: string
  shareTargetKind?: 'chat' | 'group'
  shareTargetId?: string
  externalFiles?: File[]
  onExternalFilesConsumed?: () => void
  replyTo?: DecryptedMessage | null
  replyToSenderLabel?: string | null
  onCancelReply?: () => void
  /** Membri del gruppo suggeribili con `@nome`. */
  mentionCandidates?: MentionCandidate[]
}

/**
 * Classifica l'errore di upload di un allegato chat in un descrittore traducibile
 * e segnala se proporre la modale di upgrade dello spazio (402 / 507).
 */
export function classifyUploadError(
  e: unknown,
  kind: string,
  online: boolean,
): { error: Messaggio; showUpgrade: boolean } {
  const m = e instanceof Error ? e.message : ''
  if (e instanceof AttachmentTooLargeError || (e instanceof BlossomUploadError && e.status === 413)) {
    return { error: { chiave: 'chat.input.tooLarge' }, showUpgrade: false }
  }
  if ((e instanceof BlossomUploadError && e.status === 402) || m.includes('402')) {
    return { error: { chiave: 'chat.input.outOfSpace', vars: { kind } }, showUpgrade: true }
  }
  if (e instanceof BlossomUploadError && e.status === 507) {
    return { error: daErrore(e, 'chat.input.uploadFailed', { kind }), showUpgrade: true }
  }
  if (e instanceof BlossomUploadError && e.status === 429) {
    return { error: daErrore(e, 'chat.input.uploadFailed', { kind }), showUpgrade: false }
  }
  if (!online) {
    return { error: { chiave: 'chat.input.offline', vars: { kind } }, showUpgrade: false }
  }
  return { error: { chiave: 'chat.input.uploadFailed', vars: { kind } }, showUpgrade: false }
}

export function MessageInput({ onSend, onSendMedia, onSendLocation, disabled, storageKey, shareTargetKind, shareTargetId, externalFiles, onExternalFilesConsumed, replyTo, replyToSenderLabel, onCancelReply, encryptMedia, mentionCandidates }: Props) {
  const { t } = useTranslation()
  const { publicKey, hasKey, loginMethod } = useAuthStore()
  const { uploadServer, blossomServer, blossomFallbackServers, blossomAutoMirror, compressPhotos } = useSettingsStore()
  const pendingForChat = useIncomingShareStore((s) => s.pendingForChat)
  const pendingForGroup = useIncomingShareStore((s) => s.pendingForGroup)
  const [text, setText] = useState(() => (storageKey ? readSessionDraft(storageKey) : ''))
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [uploadError, setUploadError] = useMessaggio()
  const [showLocation, setShowLocation] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [pendingFileQueue, setPendingFileQueue] = useState<File[]>([])
  const [pendingQueueTotal, setPendingQueueTotal] = useState(0)
  const [pendingQueueIndex, setPendingQueueIndex] = useState(0)
  const [cursorPos, setCursorPos] = useState(0)
  const [activeMentionIdx, setActiveMentionIdx] = useState(0)
  const [dismissedMentionStart, setDismissedMentionStart] = useState<number | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const userEditedRef = useRef(false)
  const textRef = useRef(text)
  textRef.current = text
  const bozzaPendente = useRef<{ owner: string; key: string; text: string } | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const canUpload = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  // Ripristino e persistenza bozza per conversazione:
  // - lettura sincrona iniziale da sessionStorage per evitare sfarfallio;
  // - lettura asincrona da IndexedDB cifrato (o promozione di bozze scritte
  //   prima dello sblocco della chiave at-rest);
  // - salvataggio differito (400ms) e flush allo smontaggio / cambio chat.
  useEffect(() => {
    setPendingFile(null)
    setPendingFileQueue([])
    setPendingQueueTotal(0)
    setPendingQueueIndex(0)
    setUploadError(null)
    setShowLocation(false)
    userEditedRef.current = false
    const owner = publicKey
    const sessionDraft = storageKey ? readSessionDraft(storageKey) : ''
    setText(sessionDraft)
    if (textareaRef.current) {
      if (sessionDraft) autoRidimensiona(textareaRef.current)
      else textareaRef.current.style.height = '42px'
    }
    let cancelled = false
    if (storageKey && owner) {
      void readDraft(storageKey).then((persisted) => {
        if (cancelled || userEditedRef.current) return
        const auth = useAuthStore.getState()
        if (!shouldFlushDraft({ isAuthenticated: auth.isAuthenticated, currentPubkey: auth.publicKey, draftOwner: owner })) return
        if (persisted) {
          setText(persisted)
          if (textareaRef.current) autoRidimensiona(textareaRef.current)
        }
      })
    }
    const unregister = registerRehydrate(() => {
      if (!storageKey || cancelled) return
      const auth = useAuthStore.getState()
      if (!shouldFlushDraft({ isAuthenticated: auth.isAuthenticated, currentPubkey: auth.publicKey, draftOwner: owner })) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        bozzaPendente.current = null
        userEditedRef.current = false
        return
      }
      if (userEditedRef.current && textRef.current) {
        if (getDbKey()) void writeDraft(storageKey, textRef.current)
      } else if (!userEditedRef.current && !textRef.current) {
        void readDraft(storageKey).then((persisted) => {
          if (cancelled || userEditedRef.current || !persisted) return
          const cur = useAuthStore.getState()
          if (!shouldFlushDraft({ isAuthenticated: cur.isAuthenticated, currentPubkey: cur.publicKey, draftOwner: owner })) return
          setText(persisted)
          if (textareaRef.current) autoRidimensiona(textareaRef.current)
        })
      }
    })
    return () => {
      cancelled = true
      unregister()
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      const p = bozzaPendente.current
      bozzaPendente.current = null
      if (p) {
        const auth = useAuthStore.getState()
        if (shouldFlushDraft({ isAuthenticated: auth.isAuthenticated, currentPubkey: auth.publicKey, draftOwner: p.owner })) {
          void writeDraft(p.key, p.text)
        }
      }
    }
  }, [storageKey, publicKey])

  // Consume incoming Share Target payload dispatched to this conversation.
  useEffect(() => {
    if (!shareTargetKind || !shareTargetId) return
    const payload =
      shareTargetKind === 'chat'
        ? useIncomingShareStore.getState().consumeForChat(shareTargetId)
        : useIncomingShareStore.getState().consumeForGroup(shareTargetId)
    if (!payload) return
    if (payload.kind === 'text') {
      userEditedRef.current = true
      setText((prev) => (prev.trim() ? `${prev}\n${payload.text}` : payload.text))
      if (textareaRef.current) autoRidimensiona(textareaRef.current)
      return
    }
    if (payload.caption) {
      userEditedRef.current = true
      setText((prev) => (prev.trim() ? `${prev}\n${payload.caption}` : payload.caption))
      if (textareaRef.current) autoRidimensiona(textareaRef.current)
    }
    if (payload.files.length > 0) {
      setUploadError(null)
      setPendingFileQueue(payload.files)
      setPendingQueueTotal(payload.files.length)
      setPendingQueueIndex(0)
    }
  }, [storageKey, shareTargetKind, shareTargetId, pendingForChat, pendingForGroup])

  // Drain queued shared files one at a time, only when idle.
  useEffect(() => {
    if (pendingFile || uploading || pendingFileQueue.length === 0) return
    const [next, ...rest] = pendingFileQueue
    setPendingFileQueue(rest)
    setPendingQueueIndex((prev) => prev + 1)
    if (next.size > MAX_ATTACHMENT_BYTES) {
      setUploadError({ chiave: 'chat.input.tooLarge' })
      if (rest.length === 0) {
        setPendingQueueTotal(0)
        setPendingQueueIndex(0)
      }
      return
    }
    setPendingFile(next)
  }, [pendingFile, uploading, pendingFileQueue])

  // Scrittura DIFFERITA (400ms di quiete) per non pesare sulla digitazione su
  // iOS/mobile. Parte solo dopo un'azione dell'utente (`userEditedRef`) così
  // l'idratazione iniziale non sovrascrive la bozza cifrata con stringa vuota.
  // Il flush allo smontaggio è nell'effetto legato solo a `storageKey`.
  useEffect(() => {
    if (!storageKey || !publicKey || !userEditedRef.current) return
    const pending = { owner: publicKey, key: storageKey, text }
    bozzaPendente.current = pending
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      bozzaPendente.current = null
      const auth = useAuthStore.getState()
      if (shouldFlushDraft({ isAuthenticated: auth.isAuthenticated, currentPubkey: auth.publicKey, draftOwner: pending.owner })) {
        void writeDraft(pending.key, pending.text)
      }
    }, 400)
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
  }, [text, storageKey, publicKey])

  const handleSend = () => {
    const t = text.trim()
    if (!t) return
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    bozzaPendente.current = null
    userEditedRef.current = false
    onSend(t)
    setText('')
    setCursorPos(0)
    setActiveMentionIdx(0)
    setDismissedMentionStart(null)
    if (storageKey) void writeDraft(storageKey, '')
    if (textareaRef.current) {
      textareaRef.current.style.height = '42px'
    }
    textareaRef.current?.focus()
  }

  const activeMention = useMemo(() => {
    if (!mentionCandidates || mentionCandidates.length === 0) return null
    return findActiveMentionQuery(text, cursorPos)
  }, [mentionCandidates, text, cursorPos])

  const filteredMentions = useMemo(() => {
    if (!activeMention || !mentionCandidates || mentionCandidates.length === 0) return []
    if (dismissedMentionStart === activeMention.start) return []
    return filterMentionCandidates(mentionCandidates, activeMention.query)
  }, [activeMention, mentionCandidates, dismissedMentionStart])

  useEffect(() => {
    setActiveMentionIdx(0)
  }, [activeMention?.query])

  useEffect(() => {
    if (!activeMention || activeMention.start !== dismissedMentionStart) {
      setDismissedMentionStart(null)
    }
  }, [activeMention, dismissedMentionStart])

  const selectMention = (candidate: MentionCandidate) => {
    if (!activeMention) return
    const applied = applyMentionSelection(text, activeMention, candidate.name)
    userEditedRef.current = true
    setText(applied.text)
    setCursorPos(applied.cursor)
    setActiveMentionIdx(0)
    setDismissedMentionStart(null)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(applied.cursor, applied.cursor)
      autoRidimensiona(el)
    })
  }

  const syncCursor = (el: HTMLTextAreaElement) => {
    setCursorPos(el.selectionStart ?? el.value.length)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Invio durante la composizione IME (giapponese, cinese, coreano, e alcune
    // tastiere Android con suggerimenti) conferma la parola, non il messaggio.
    if (e.nativeEvent.isComposing) return
    if (filteredMentions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveMentionIdx((i) => (i + 1) % filteredMentions.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveMentionIdx((i) => (i - 1 + filteredMentions.length) % filteredMentions.length)
        return
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        e.preventDefault()
        selectMention(filteredMentions[activeMentionIdx] ?? filteredMentions[0])
        return
      }
      if (e.key === 'Escape' && activeMention) {
        e.preventDefault()
        setDismissedMentionStart(activeMention.start)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    userEditedRef.current = true
    setText(e.target.value)
    setCursorPos(e.target.selectionStart ?? e.target.value.length)
    autoRidimensiona(e.target)
  }

  /**
   * Adatta l'altezza del campo al contenuto, SENZA bloccare la digitazione.
   *
   * `height = 'auto'` invalida il layout e la lettura successiva di `scrollHeight`
   * ne forza il ricalcolo SINCRONO, e in una chat il documento contiene l'intera
   * lista messaggi, quindi il costo cresce con la conversazione. Farlo dentro il
   * gestore del tasto significa far aspettare ogni carattere: su iOS era percepito
   * come tastiera lenta.
   *
   * In requestAnimationFrame il ricalcolo avviene comunque, ma dopo che il
   * carattere e' gia' comparso. Una sola misura in volo alla volta: se si digita
   * in fretta le richieste intermedie vengono annullate, e l'ultima vince.
   */
  const rafRef = useRef<number | null>(null)
  const autoRidimensiona = (el: HTMLTextAreaElement) => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      el.style.height = 'auto'
      el.style.height = Math.min(el.scrollHeight, 128) + 'px'
    })
  }

  const handleUploadFile = async (
    file: File,
    options?: { compress?: boolean; stripMetadata?: boolean },
  ) => {
    if (!canUpload) {
      setUploadError({ chiave: 'chat.input.uploadUnavailable' })
      return
    }
    setUploading(true)
    setUploadProgress(0)
    setUploadError(null)
    try {
      const doCompress = options?.compress ?? compressPhotos
      const doStrip = options?.stripMetadata ?? true
      const fileToUpload = shouldCompressImage(file.type, true)
        ? await prepareImageForUpload(file, { compress: doCompress, stripMetadata: doStrip })
        : file
      if (fileToUpload.size > MAX_ATTACHMENT_BYTES) {
        setUploadError({ chiave: 'chat.input.tooLarge' })
        return
      }
      const mediaType = classifyMediaType(fileToUpload.type)
      if (encryptMedia && onSendMedia) {
        // Media E2EE: cifra il file, carica SOLO il ciphertext; chiave/nonce/hash
        // viaggeranno nei tag del rumor kind:15 (cifrato), mai al server.
        // Destinazione Blossom, NON NIP-96: i media host NIP-96 rifiutano il
        // ciphertext octet-stream, Blossom lo accetta (store di blob per hash).
        const { encryptedFile, meta } = await encryptFileForUpload(fileToUpload)
        const url = await uploadBlobBlossomWithRetry(
          encryptedFile,
          blossomServer,
          loginMethod,
          {
            onProgress: (pct) => setUploadProgress(pct),
            precomputedSha256: meta.hash,
          },
        )
        if (blossomAutoMirror && blossomFallbackServers.length > 0 && meta.hash) {
          for (const target of blossomFallbackServers) {
            void mirrorBlobBlossom(url, meta.hash, target, loginMethod).catch(() => {})
          }
        }
        onSendMedia(url, mediaType, meta)
      } else {
        const url = await uploadFileAny(fileToUpload, uploadServer, loginMethod)
        if (onSendMedia) {
          onSendMedia(url, mediaType)
        } else {
          onSend(url)
        }
      }
    } catch (e) {
      // Il sostantivo è tradotto a parte e passa come segnaposto: la frase
      // resta una chiave sola, quindi l'articolo e l'ordine delle parole
      // restano liberi da lingua a lingua.
      const kind = t(
        classifyMediaType(file.type) === 'audio' ? 'chat.mediaKind.audio' : 'chat.mediaKind.attachment',
      )
      const classified = classifyUploadError(e, kind, navigator.onLine)
      setUploadError(classified.error)
      if (classified.showUpgrade) {
        useUpgradeStore.getState().show()
      }
      console.error('upload error:', e)
    } finally {
      setUploading(false)
      setUploadProgress(null)
    }
  }

  const handleRecordingComplete = (file: File) => handleUploadFile(file)

  const enqueueFiles = (files: File[]) => {
    if (files.length === 0 || disabled) return
    if (!canUpload) {
      setUploadError({ chiave: 'chat.input.uploadUnavailable' })
      return
    }
    if (!pendingFile && !uploading && pendingFileQueue.length === 0 && files.length === 1) {
      const single = files[0]
      if (single.size > MAX_ATTACHMENT_BYTES) {
        setUploadError({ chiave: 'chat.input.tooLarge' })
        return
      }
      setUploadError(null)
      setPendingFile(single)
      return
    }
    const wasIdle = !pendingFile && pendingFileQueue.length === 0
    setUploadError(null)
    setPendingFileQueue((prev) => [...prev, ...files])
    setPendingQueueTotal((prev) => (wasIdle ? files.length : prev + files.length))
    if (wasIdle) setPendingQueueIndex(0)
  }

  useEffect(() => {
    if (!externalFiles || externalFiles.length === 0) return
    enqueueFiles(externalFiles)
    onExternalFilesConsumed?.()
  }, [externalFiles]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    enqueueFiles(files)
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled || uploading) return
    const items = e.clipboardData?.items
    if (!items) return
    const pasted: File[] = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.kind === 'file') {
        const file = item.getAsFile()
        if (file) pasted.push(file)
      }
    }
    if (pasted.length > 0) {
      e.preventDefault()
      enqueueFiles(pasted)
    }
  }

  return (
    <div
      className="px-2.5 sm:px-4 py-2 bg-white dark:bg-amoled-surface border-t border-gray-200 dark:border-amoled-border flex flex-col gap-1 shrink-0"
      style={{ paddingBottom: 'max(0.5rem, calc(var(--safe-bottom, env(safe-area-inset-bottom, 0px)) - 0.5rem))' }}
    >
      {filteredMentions.length > 0 && !disabled && (
        <div
          role="listbox"
          aria-label={t('chat.mentions.title')}
          className="motion-popover-in origin-bottom-left mb-1 max-h-48 overflow-y-auto rounded-xl border border-obsidian-line/80 dark:border-amoled-border bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md shadow-modal-light dark:shadow-modal-dark py-1"
        >
          {filteredMentions.map((candidate, idx) => {
            const active = idx === activeMentionIdx
            return (
              <button
                key={candidate.pubkey}
                type="button"
                role="option"
                aria-selected={active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectMention(candidate)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? 'bg-primary/10 dark:bg-purple-500/20 text-primary dark:text-purple-200 font-medium'
                    : 'text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted'
                }`}
              >
                <span className="w-6 h-6 rounded-full bg-primary/10 dark:bg-purple-500/20 text-primary dark:text-purple-300 text-xs font-bold flex items-center justify-center shrink-0">
                  @
                </span>
                <span className="truncate">{candidate.name}</span>
              </button>
            )
          })}
        </div>
      )}
      {replyTo && replyToSenderLabel && (
        <div className="motion-banner-in flex items-center gap-2 rounded-xl bg-obsidian-tint/70 dark:bg-purple-500/[0.08] border border-obsidian-line/70 dark:border-purple-500/20 px-2.5 py-1.5 mb-1.5">
          <div className="w-0.5 h-9 bg-primary rounded-full shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-primary dark:text-purple-300 leading-none mb-0.5">{replyToSenderLabel}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate leading-snug">
              {replyTo.content.trim() || replyTo.mediaUrl || t('chat.attachment')}
            </p>
          </div>
          <button
            onClick={onCancelReply}
            className="shrink-0 w-6 h-6 flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
            aria-label={t('chat.input.cancelReply')}
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      )}
      {uploading && (
        <div className="px-1 pb-1 space-y-1" aria-live="polite">
          <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400">
            <span>{t('chat.input.uploadingShort')}</span>
            {uploadProgress !== null && <span className="font-mono">{uploadProgress}%</span>}
          </div>
          <div className="w-full h-1 rounded-full bg-gray-200 dark:bg-amoled-muted overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-primary-light to-purple-500 transition-[width] duration-150"
              style={{ width: `${uploadProgress ?? 15}%` }}
            />
          </div>
        </div>
      )}
      {uploadError && (
        <div className="flex items-center justify-between gap-2 px-1">
          <p className="text-xs text-red-500 dark:text-red-400">{uploadError}</p>
          <button
            onClick={() => setUploadError(null)}
            className="shrink-0 text-red-400 hover:text-red-600 dark:hover:text-red-300 transition-colors"
            aria-label={t('chat.input.dismissError')}
          >
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>
      )}
      <div className={`flex items-end gap-1.5 sm:gap-2 ${isRecording ? 'justify-end' : ''}`}>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleFileChange}
          disabled={disabled || uploading || !canUpload}
        />

        {!isRecording && (
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || uploading || !canUpload}
            className="w-10 h-10 rounded-full bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-200 dark:hover:bg-amoled-muted press-scale transition-colors disabled:opacity-40 shrink-0"
            aria-label={t('chat.input.attachFile')}
            title={t('chat.input.attachFile')}
          >
            <Icon name="clip" className="w-5 h-5" />
          </button>
        )}

        {!isRecording && onSendLocation && (
          <button
            onClick={() => setShowLocation(true)}
            disabled={disabled || uploading || !canUpload}
            className="w-10 h-10 rounded-full bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-200 dark:hover:bg-amoled-muted press-scale transition-colors disabled:opacity-40 shrink-0"
            aria-label={t('chat.input.shareLocation')}
            title={t('chat.input.shareLocation')}
          >
            <Icon name="pin" className="w-5 h-5" />
          </button>
        )}

        {!isRecording && (
          <textarea
            ref={textareaRef}
            value={text}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onKeyUp={(e) => syncCursor(e.currentTarget)}
            onClick={(e) => syncCursor(e.currentTarget)}
            onSelect={(e) => syncCursor(e.currentTarget)}
            onPaste={handlePaste}
            rows={1}
            placeholder={
              disabled ? t('chat.input.placeholderLocked') : t('chat.input.placeholder')
            }
            aria-label={
              disabled ? t('chat.input.placeholderLocked') : t('chat.input.placeholder')
            }
            disabled={disabled || uploading}
            className="
              flex-1 min-w-0 resize-none rounded-xl border border-obsidian-line/90 dark:border-amoled-border
              px-4 py-2.5 text-base
              bg-white dark:bg-amoled-elevated
              text-gray-900 dark:text-gray-100
              placeholder:text-gray-400 dark:placeholder:text-gray-600
              focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary
              transition-[border-color,box-shadow] duration-150
              disabled:bg-gray-50 dark:disabled:bg-amoled-muted disabled:text-gray-400 dark:disabled:text-gray-600
              overflow-y-auto
            "
            style={{ height: '42px', maxHeight: '128px' }}
          />
        )}

        {/* W-UX-9: su schermi stretti (360px) microfono e Invia si alternano
            nello stesso slot (48px di testo in più e niente tap accidentali
            fra microfono e invio). */}
        {uploading ? (
          <div
            className="w-10 h-10 flex items-center justify-center shrink-0"
            aria-label={t('chat.input.uploading')}
            title={t('chat.input.uploadingShort')}
          >
            <span className="w-4 h-4 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : text.trim().length > 0 && !isRecording ? (
          <button
            onClick={handleSend}
            // Evita che il tap sul bottone tolga il focus alla textarea: così la
            // tastiera non si chiude tra un messaggio e l'altro (iOS + Android).
            // Insieme al focus() in handleSend rende l'invio multiplo fluido.
            onMouseDown={(e) => e.preventDefault()}
            disabled={disabled || uploading}
            className="motion-pop-in press-scale shadow-violet-sm w-10 h-10 rounded-full bg-gradient-to-br from-primary to-primary-light text-white dark:from-purple-500 dark:to-purple-400 dark:text-amoled-bg flex items-center justify-center hover:brightness-110 transition disabled:opacity-40 shrink-0"
            aria-label={t('chat.input.send')}
          >
            <Icon name="send" className="w-[18px] h-[18px]" />
          </button>
        ) : (
          <VoiceRecorder onRecordingComplete={handleRecordingComplete} onError={setUploadError} onRecordingChange={setIsRecording} />
        )}
      </div>

      {showLocation && onSendLocation && (
        <LocationShareModal
          onClose={() => setShowLocation(false)}
          onConfirm={onSendLocation}
        />
      )}

      {pendingFile && (
        <AttachmentPreviewModal
          file={pendingFile}
          defaultCompress={compressPhotos}
          queuePosition={pendingQueueTotal > 1 ? pendingQueueIndex : undefined}
          queueTotal={pendingQueueTotal > 1 ? pendingQueueTotal : undefined}
          onCancel={() => {
            setPendingFile(null)
            setPendingFileQueue([])
            setPendingQueueTotal(0)
            setPendingQueueIndex(0)
          }}
          onSend={(options) => {
            const f = pendingFile
            setPendingFile(null)
            if (pendingFileQueue.length === 0) {
              setPendingQueueTotal(0)
              setPendingQueueIndex(0)
            }
            void handleUploadFile(f, options)
          }}
        />
      )}
    </div>
  )
}
