import { useUpgradeStore } from '../../store/upgradeStore'
import { useState, useRef, useEffect } from 'react'
import { Icon } from '../ui/Icon'
import { VoiceRecorder } from './VoiceRecorder'
import { LocationShareModal } from './LocationShareModal'
import { AttachmentPreviewModal } from './AttachmentPreviewModal'
import { uploadFileAny } from '../../lib/nostr/nip96'
import { uploadBlobBlossom } from '../../lib/nostr/blossom'
import { encryptFileForUpload } from '../../lib/media/mediaCrypto'
import { compressImageFile, shouldCompressImage } from '../../lib/media/compressImage'
import type { FileMeta } from '../../lib/nostr/nip17'
import { useAuthStore } from '../../store/authStore'
import { isRemoteLogin } from '../../lib/nostr/remoteSigner'
import { useSettingsStore } from '../../store/settingsStore'
import type { DecryptedMessage } from '../../types/nostr'
import { useTranslation } from '../../i18n'
import { useMessaggio } from '../../i18n/messaggio'

const ACCEPTED_FILE_TYPES = 'image/*,video/*,audio/*,.pdf,.txt,.doc,.docx,.zip'

function getMediaType(file: File): 'image' | 'audio' | 'video' | 'file' {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('audio/')) return 'audio'
  if (file.type.startsWith('video/')) return 'video'
  return 'file'
}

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
  replyTo?: DecryptedMessage | null
  replyToSenderLabel?: string | null
  onCancelReply?: () => void
}

function scriviBozza(key: string, text: string) {
  if (text) sessionStorage.setItem(`draft:${key}`, text)
  else sessionStorage.removeItem(`draft:${key}`)
}

export function MessageInput({ onSend, onSendMedia, onSendLocation, disabled, storageKey, replyTo, replyToSenderLabel, onCancelReply, encryptMedia }: Props) {
  const { t } = useTranslation()
  const { hasKey, loginMethod } = useAuthStore()
  const { uploadServer, blossomServer, compressPhotos } = useSettingsStore()
  const [text, setText] = useState(() =>
    storageKey ? (sessionStorage.getItem(`draft:${storageKey}`) ?? '') : ''
  )
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [uploadError, setUploadError] = useMessaggio()
  const [showLocation, setShowLocation] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const canUpload = isRemoteLogin(loginMethod ?? 'generated') || hasKey

  // Restore draft when conversation changes
  useEffect(() => {
    setPendingFile(null)
    const draft = storageKey ? (sessionStorage.getItem(`draft:${storageKey}`) ?? '') : ''
    setText(draft)
    if (textareaRef.current) {
      textareaRef.current.style.height = '42px'
    }
  }, [storageKey])

  // Persist draft on change, sessionStorage: dura solo la sessione del tab,
  // non sopravvive alla chiusura del browser (nessuna bozza in chiaro persistente).
  //
  // Scrittura DIFFERITA: sessionStorage.setItem e' sincrono e bloccava il thread a
  // ogni singolo tasto. Su iOS, insieme al reflow dell'autosize, si sentiva come
  // tastiera che risponde in ritardo. 400ms di quiete sono impercettibili per
  // l'utente e riducono le scritture di un ordine di grandezza; la bozza viene
  // comunque salvata subito allo smontaggio (cambio chat, chiusura del pannello).
  //
  // Il salvataggio allo smontaggio sta in un effetto A PARTE, legato solo alla
  // chiave: prima il cleanup del debounce salvava anche lui, e girava a ogni
  // tasto (cambia `text` → cleanup → setItem sincrono), annullando il debounce.
  const bozzaPendente = useRef<{ key: string; text: string } | null>(null)
  useEffect(() => {
    if (!storageKey) return
    bozzaPendente.current = { key: storageKey, text }
    const timer = setTimeout(() => {
      scriviBozza(storageKey, text)
      bozzaPendente.current = null
    }, 400)
    return () => clearTimeout(timer)
  }, [text, storageKey])
  useEffect(() => () => {
    const p = bozzaPendente.current
    bozzaPendente.current = null
    if (p) scriviBozza(p.key, p.text)
  }, [storageKey])

  const handleSend = () => {
    const t = text.trim()
    if (!t) return
    onSend(t)
    setText('')
    if (storageKey) sessionStorage.removeItem(`draft:${storageKey}`)
    if (textareaRef.current) {
      textareaRef.current.style.height = '42px'
    }
    textareaRef.current?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Invio durante la composizione IME (giapponese, cinese, coreano, e alcune
    // tastiere Android con suggerimenti) conferma la parola, non il messaggio.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value)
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

  const handleUploadFile = async (file: File, compressOverride?: boolean) => {
    if (!canUpload) return
    setUploading(true)
    setUploadProgress(0)
    setUploadError(null)
    try {
      const doCompress = compressOverride ?? compressPhotos
      const fileToUpload = shouldCompressImage(file.type, doCompress)
        ? await compressImageFile(file)
        : file
      const mediaType = getMediaType(fileToUpload)
      if (encryptMedia && onSendMedia) {
        // Media E2EE: cifra il file, carica SOLO il ciphertext; chiave/nonce/hash
        // viaggeranno nei tag del rumor kind:15 (cifrato), mai al server.
        // Destinazione Blossom, NON NIP-96: i media host NIP-96 rifiutano il
        // ciphertext octet-stream, Blossom lo accetta (store di blob per hash).
        const { encryptedFile, meta } = await encryptFileForUpload(fileToUpload)
        const url = await uploadBlobBlossom(
          encryptedFile,
          blossomServer,
          loginMethod,
          (pct) => setUploadProgress(pct),
        )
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
        getMediaType(file) === 'audio' ? 'chat.mediaKind.audio' : 'chat.mediaKind.attachment',
      )
      const m = e instanceof Error ? e.message : ''
      // 402 = spazio Blossom esaurito: offri l'acquisto invece di un errore secco.
      if (m.includes('402')) {
        setUploadError({ chiave: 'chat.input.outOfSpace', vars: { kind } })
        useUpgradeStore.getState().show()
      } else if (!navigator.onLine) {
        // A differenza del testo (outbox con retry), un media fallisce all'UPLOAD,
        // prima che esista una bolla da ritentare. Il file però non è perso: sta
        // sul disco. Diciamo di ri-allegarlo online invece di un "Riprova" che
        // suggerirebbe un bottone di retry inesistente.
        setUploadError({ chiave: 'chat.input.offline', vars: { kind } })
      } else {
        setUploadError({ chiave: 'chat.input.uploadFailed', vars: { kind } })
      }
      console.error('upload error:', e)
    } finally {
      setUploading(false)
      setUploadProgress(null)
    }
  }

  const handleRecordingComplete = (file: File) => handleUploadFile(file)

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setPendingFile(file)
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled || uploading || !canUpload) return
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          e.preventDefault()
          setPendingFile(file)
          return
        }
      }
    }
  }

  return (
    <div
      className="px-2.5 sm:px-4 py-2 bg-white dark:bg-amoled-surface border-t border-gray-200 dark:border-amoled-border flex flex-col gap-1 shrink-0"
      style={{ paddingBottom: 'max(0.5rem, calc(var(--safe-bottom, env(safe-area-inset-bottom, 0px)) - 0.5rem))' }}
    >
      {replyTo && replyToSenderLabel && (
        <div className="flex items-center gap-2 px-1 pb-1">
          <div className="w-0.5 h-9 bg-primary rounded-full shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-primary leading-none mb-0.5">{replyToSenderLabel}</p>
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
      <div className="flex items-end gap-1.5 sm:gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_FILE_TYPES}
          className="hidden"
          onChange={handleFileChange}
          disabled={disabled || uploading || !canUpload}
        />

        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled || uploading || !canUpload}
          className="w-10 h-10 rounded-full bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors disabled:opacity-40 shrink-0"
          aria-label={t('chat.input.attachFile')}
          title={t('chat.input.attachFile')}
        >
          <Icon name="clip" className="w-5 h-5" />
        </button>

        {onSendLocation && (
          <button
            onClick={() => setShowLocation(true)}
            disabled={disabled || uploading || !canUpload}
            className="w-10 h-10 rounded-full bg-gray-100 dark:bg-amoled-elevated text-gray-500 dark:text-gray-400 flex items-center justify-center hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors disabled:opacity-40 shrink-0"
            aria-label={t('chat.input.shareLocation')}
            title={t('chat.input.shareLocation')}
          >
            <Icon name="pin" className="w-5 h-5" />
          </button>
        )}

        <textarea
          ref={textareaRef}
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={1}
          placeholder={
            disabled ? t('chat.input.placeholderLocked') : t('chat.input.placeholder')
          }
          disabled={disabled || uploading}
          className="
            flex-1 resize-none rounded-xl border border-gray-200 dark:border-amoled-border
            px-4 py-2.5 text-base
            bg-white dark:bg-amoled-elevated
            text-gray-900 dark:text-gray-100
            placeholder:text-gray-400 dark:placeholder:text-gray-600
            focus:outline-none focus:ring-2 focus:ring-primary
            disabled:bg-gray-50 dark:disabled:bg-amoled-muted disabled:text-gray-400 dark:disabled:text-gray-600
            overflow-y-auto
          "
          style={{ height: '42px', maxHeight: '128px' }}
        />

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
        ) : text.trim().length > 0 ? (
          <button
            onClick={handleSend}
            // Evita che il tap sul bottone tolga il focus alla textarea: così la
            // tastiera non si chiude tra un messaggio e l'altro (iOS + Android).
            // Insieme al focus() in handleSend rende l'invio multiplo fluido.
            onMouseDown={(e) => e.preventDefault()}
            disabled={disabled || uploading}
            className="w-10 h-10 rounded-full bg-gradient-to-br from-primary-light to-purple-500 text-white dark:text-amoled-bg flex items-center justify-center hover:brightness-110 transition disabled:opacity-40 shrink-0"
            aria-label={t('chat.input.send')}
          >
            <Icon name="send" className="w-[18px] h-[18px]" />
          </button>
        ) : (
          <VoiceRecorder onRecordingComplete={handleRecordingComplete} onError={setUploadError} />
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
          onCancel={() => setPendingFile(null)}
          onSend={(compress) => {
            const f = pendingFile
            setPendingFile(null)
            void handleUploadFile(f, compress)
          }}
        />
      )}
    </div>
  )
}
