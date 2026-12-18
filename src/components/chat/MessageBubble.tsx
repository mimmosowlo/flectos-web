import {hasMessageTime} from '../../lib/chat/messageOrder'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { copyText } from '../../lib/clipboard'
import { format } from 'date-fns'
// Le due lingue di date-fns: l'orario era formattato sempre in italiano.
import { enUS as dataEn, it as dataIt } from 'date-fns/locale'
import type { DecryptedMessage } from '../../types/nostr'
import { parseGeoUri } from '../../lib/geo/geohash'
import { decryptMediaToObjectUrl } from '../../lib/media/mediaCrypto'
import { LocationCard } from './LocationCard'
import { useDialogFocus } from '../ui/useDialogFocus'
import { DriveShareCard, parseShareMessage } from './DriveShareCard'
import { Icon } from '../ui/Icon'
import { DeliveryDetails } from './DeliveryDetails'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'

const MarkdownMessage = lazy(() => import('./MarkdownMessage'))

interface Props {
  message: DecryptedMessage
  replyToSenderLabel?: string
  /** Reazioni sul messaggio: senderPubkey → emoji. */
  reactions?: Record<string, string>
  /** Pubkey dell'utente corrente (per evidenziare la propria reazione). */
  myPubkey?: string
  onForward?: (content: string) => void
  onDelete?: (id: string) => void
  onReply?: (message: DecryptedMessage) => void
  onOpenReply?: () => void
  onReact?: (emoji: string) => void
  /** Elimina per tutti (best-effort, NIP-09): presente solo sui messaggi propri. */
  onDeleteForEveryone?: () => void
  /** Ripubblica un messaggio proprio fallito (outbox). Presente solo se sendState==='failed'. */
  onRetry?: () => void
  /** True se questo messaggio continua un gruppo dello stesso mittente (angolo top
   *  squadrato + spaziatura ridotta gestita dal contenitore). */
  grouped?: boolean
  /** Termine attivo nella ricerca in-chat da evidenziare nel testo della bolla. */
  highlightQuery?: string
}

function renderHighlightedText(text: string, query: string, isOwn: boolean): React.ReactNode {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'))
  const markClass = isOwn
    ? 'bg-amber-300 text-gray-900 rounded px-0.5'
    : 'bg-amber-200 dark:bg-amber-500/40 text-inherit rounded px-0.5'
  return (
    <p className="whitespace-pre-wrap">
      {parts.map((part, i) =>
        part.toLowerCase() === query.toLowerCase() ? (
          <mark key={i} className={markClass}>{part}</mark>
        ) : (
          part
        ),
      )}
    </p>
  )
}

const AUDIO_SPEEDS = [1, 1.5, 2] as const

function VoiceAudioPlayer({ src, speedLabel }: { src: string; speedLabel: string }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [speedIdx, setSpeedIdx] = useState(0)
  const speed = AUDIO_SPEEDS[speedIdx]

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % AUDIO_SPEEDS.length
    setSpeedIdx(nextIdx)
    if (audioRef.current) audioRef.current.playbackRate = AUDIO_SPEEDS[nextIdx]
  }

  return (
    <div className="mb-2 flex items-center gap-1.5 w-full max-w-full">
      <audio
        ref={audioRef}
        controls
        src={src}
        onPlay={(e) => { e.currentTarget.playbackRate = speed }}
        className="flex-1 min-w-0"
      />
      <button
        type="button"
        onClick={cycleSpeed}
        aria-label={speedLabel}
        title={speedLabel}
        className="shrink-0 px-2 py-1 rounded-full text-[11px] font-semibold tabular-nums bg-black/10 dark:bg-white/15 hover:bg-black/20 dark:hover:bg-white/25 transition"
      >
        {speed}×
      </button>
    </div>
  )
}

// Set di emoji del picker rapido delle reazioni.
const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

function isSafeUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch { return false }
}

function fileNameFromUrl(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/')
    const name = parts[parts.length - 1]
    return name || 'file'
  } catch {
    return 'file'
  }
}

// Immagine inline da Markdown: non caricata automaticamente per evitare
// IP leak tramite tracking pixel inviati da mittenti malevoli.
// L'utente decide esplicitamente se caricare ogni immagine.
function InlineImage({ src, alt }: { src?: string; alt?: string }) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState(false)

  if (!src || !isSafeUrl(src)) {
    return (
      <span className="inline-flex items-center gap-1 text-xs italic text-gray-500 dark:text-gray-400">
        <Icon name="image" className="w-3.5 h-3.5" /> {t('chat.bubble.imageRemoved')}
      </span>
    )
  }
  if (!loaded) {
    return (
      <button
        onClick={() => setLoaded(true)}
        className="inline-flex items-center gap-1 text-xs text-purple-500 dark:text-purple-400 underline underline-offset-2 hover:text-purple-700 dark:hover:text-purple-300 transition-colors"
        title={src}
      >
        <Icon name="image" className="w-3.5 h-3.5" /> {t('chat.bubble.loadImage')}
      </button>
    )
  }
  return (
    <img
      src={src}
      alt={alt || ''}
      referrerPolicy="no-referrer"
      className="rounded max-w-full my-1"
    />
  )
}

export function MessageBubble({ message, replyToSenderLabel, reactions, myPubkey, onForward, onDelete, onReply, onOpenReply, onReact, onDeleteForEveryone, onRetry, grouped, highlightQuery }: Props) {
  const { t, locale } = useTranslation()
  const { content, createdAt, isOwn, mediaUrl, mediaType, id, mediaKey, mediaNonce, mediaHash, mediaMime } = message
  // 24 ore in italiano, 12 con AM/PM in inglese (GLOSSARIO-i18n.md §4.4: la
  // variante scelta è en-US). Il formato è una proprietà della LINGUA, non del
  // messaggio: `HH:mm` in un'interfaccia inglese si legge, ma non è la forma
  // che un anglofono si aspetta.
  const time = !hasMessageTime(message) ? t('search.unknownDate') : format(createdAt * 1000, locale === 'it' ? 'HH:mm' : 'h:mm a', {
    locale: locale === 'it' ? dataIt : dataEn,
  })

  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // I messaggi propri (isOwn) hanno mediaUrl che abbiamo caricato noi: consenso implicito.
  // Per i messaggi ricevuti il caricamento automatico rivelerebbe IP + timestamp al mittente.
  const [mediaConsented, setMediaConsented] = useState(message.isOwn)
  const [showDelivery, setShowDelivery] = useState(false)
  const [lightbox, setLightbox] = useState(false) // ingrandimento immagine in-page (no nav top-level, #2)
  const menuRef = useRef<HTMLDivElement>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Cleanup timer al dismount per evitare memory leak
  useEffect(() => {
    return () => {
      if (longPressTimer.current) clearTimeout(longPressTimer.current)
    }
  }, [])

  // Chiude il menu al click esterno
  useEffect(() => {
    if (!menuPos) return
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuPos(null)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [menuPos])

  const openMenu = (x: number, y: number) => { setMenuPos({ x, y }); setConfirmDelete(false) }

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    openMenu(e.clientX, e.clientY)
  }

  const handleOptionsButton = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    openMenu(rect.left, rect.bottom + 4)
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0]
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null
      // Se l'utente sta selezionando testo (press+drag), lascia fare la selezione
      // nativa invece di aprire il menu opzioni sopra di essa.
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.toString().length > 0) return
      openMenu(touch.clientX, touch.clientY)
    }, 500)
  }

  const handleTouchEnd = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }

  const handleCopy = () => {
    void copyText(content)
    setMenuPos(null)
  }

  const handleForward = () => {
    onForward?.(content)
    setMenuPos(null)
  }

  const handleReply = () => {
    onReply?.(message)
    setMenuPos(null)
  }

  const handleDelete = () => {
    setMenuPos(null)
    onDelete?.(id)
  }

  const handleReactClick = (emoji: string) => {
    setMenuPos(null)
    onReact?.(emoji)
  }

  const handleDeleteForEveryone = () => {
    setMenuPos(null)
    onDeleteForEveryone?.()
  }

  const hasForward = Boolean(onForward && content)
  const hasReply = Boolean(onReply)
  const hasDelete = Boolean(onDelete)
  const hasReact = Boolean(onReact)
  const hasDeleteEveryone = Boolean(onDeleteForEveryone)
  const menuItemCount = (content ? 1 : 0) + (hasReply ? 1 : 0) + (hasForward ? 1 : 0) + (hasDelete ? 1 : 0) + (hasDeleteEveryone ? 1 : 0)
  const menuHeight = menuItemCount * 44 + (hasReact ? 52 : 0) + 16

  // Emoji delle reazioni presenti (in un DM: al massimo tu + peer). Evidenzia la propria.
  const reactionEntries = reactions ? Object.entries(reactions) : []

  // Valida mediaUrl prima di renderizzare elementi media
  const remoteMediaUrl = isSafeUrl(mediaUrl) ? mediaUrl : null

  // Media E2EE (kind:15): il file remoto è ciphertext. Al consenso dell'utente
  // (o subito per i propri messaggi) lo scarichiamo, verifichiamo lo SHA-256
  // contro il tag "x" e lo decifriamo in un object URL locale. I renderer
  // sottostanti (<img>/<audio>/<video>/<a>) ricevono il blob: URL decifrato.
  const isEncryptedMedia = Boolean(remoteMediaUrl && mediaKey && mediaNonce)
  const [decryptedUrl, setDecryptedUrl] = useState<string | null>(null)
  const [mediaError, setMediaError] = useMessaggio()
  useEffect(() => {
    if (!isEncryptedMedia || !mediaConsented || decryptedUrl) return
    let cancelled = false
    decryptMediaToObjectUrl(remoteMediaUrl!, mediaKey!, mediaNonce!, mediaHash ?? '', mediaMime ?? '')
      .then(url => { if (!cancelled) setDecryptedUrl(url) })
      .catch(e => {
        if (!cancelled) setMediaError(
          daErrore(e, 'chat.bubble.decryptFailed'),
        )
      })
    return () => { cancelled = true }
  }, [isEncryptedMedia, mediaConsented, decryptedUrl, remoteMediaUrl, mediaKey, mediaNonce, mediaHash, mediaMime])

  // URL effettivo per il rendering: blob decifrato per i media E2EE (null finché
  // il decrypt non è pronto → resta visibile il bottone/spinner), URL remoto per
  // i media legacy in chiaro.
  const safeMediaUrl = isEncryptedMedia ? decryptedUrl : remoteMediaUrl
  const mediaPending = isEncryptedMedia && mediaConsented && !decryptedUrl && !mediaError

  // components deve essere stabile (useMemo) per evitare che ReactMarkdown
  // smontimRemontare InlineImage ad ogni re-render, perdendone lo state `loaded`.
  const markdownComponents = useMemo(() => ({
    img: (props: { src?: string; alt?: string }) => <InlineImage src={props.src} alt={props.alt} />,
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={isOwn ? 'underline text-purple-200 hover:text-white' : 'underline text-purple-600 dark:text-purple-400 hover:text-purple-800'}
      >
        {children}
      </a>
    ),
    code: ({ inline, children, ...props }: { inline?: boolean; children?: React.ReactNode }) =>
      inline ? (
        <code
          className={`px-1 py-0.5 rounded text-xs font-mono ${
            isOwn ? 'bg-purple-700/50 text-purple-100' : 'bg-gray-100 dark:bg-amoled-muted text-gray-800 dark:text-gray-200'
          }`}
          {...props}
        >
          {children}
        </code>
      ) : (
        <code
          className={`block px-3 py-2 rounded-lg text-xs font-mono my-1 overflow-x-auto ${
            isOwn ? 'bg-purple-700/50 text-purple-100' : 'bg-gray-100 dark:bg-amoled-muted text-gray-800 dark:text-gray-200'
          }`}
          {...props}
        >
          {children}
        </code>
      ),
    p: ({ children }: { children?: React.ReactNode }) => (
      <p className="mb-1 last:mb-0 whitespace-pre-wrap">{children}</p>
    ),
    strong: ({ children }: { children?: React.ReactNode }) => <strong className="font-bold">{children}</strong>,
    em: ({ children }: { children?: React.ReactNode }) => <em className="italic">{children}</em>,
    del: ({ children }: { children?: React.ReactNode }) => <del className="line-through opacity-70">{children}</del>,
    h1: ({ children }: { children?: React.ReactNode }) => <p className="font-bold text-base mb-1">{children}</p>,
    h2: ({ children }: { children?: React.ReactNode }) => <p className="font-bold text-sm mb-1">{children}</p>,
    h3: ({ children }: { children?: React.ReactNode }) => <p className="font-semibold text-sm mb-0.5">{children}</p>,
    ul: ({ children }: { children?: React.ReactNode }) => <ul className="list-disc list-inside my-1 space-y-0.5">{children}</ul>,
    ol: ({ children }: { children?: React.ReactNode }) => <ol className="list-decimal list-inside my-1 space-y-0.5">{children}</ol>,
    li: ({ children }: { children?: React.ReactNode }) => <li className="text-sm">{children}</li>,
    blockquote: ({ children }: { children?: React.ReactNode }) => (
      <blockquote
        className={`border-l-2 pl-3 my-1 italic opacity-80 ${
          isOwn ? 'border-purple-300' : 'border-gray-300 dark:border-gray-600'
        }`}
      >
        {children}
      </blockquote>
    ),
    hr: () => (
      <hr className={`my-2 border-t ${isOwn ? 'border-purple-400/40' : 'border-gray-200 dark:border-amoled-border'}`} />
    ),
  }), [isOwn])

  return (
    <>
      <div
        className={`flex ${isOwn ? 'justify-end' : 'justify-start'} group`}
        onContextMenu={handleContextMenu}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchMove={handleTouchEnd}
      >
        {/* Bottone opzioni, lato sinistro per i messaggi propri */}
        {isOwn && (
          <button
            onClick={handleOptionsButton}
            className="self-center mr-1 w-6 h-6 touch:w-9 touch:h-9 rounded-md flex items-center justify-center text-gray-400 dark:text-gray-500 opacity-0 group-hover:opacity-100 focus:opacity-100 touch:opacity-60 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-all shrink-0"
            aria-label={t('chat.bubble.options')}
            aria-haspopup="true"
            aria-expanded={!!menuPos}
          >
            <Icon name="dots" className="w-4 h-4" />
          </button>
        )}

        <div
          className={`max-w-[75%] rounded-2xl px-4 py-2 shadow-sm select-none ${
            isOwn
              ? `bg-gradient-to-br from-primary-light to-purple-500 text-white rounded-br-sm${grouped ? ' rounded-tr-sm' : ''}`
              : `bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 rounded-bl-sm border border-gray-100 dark:border-amoled-border${grouped ? ' rounded-tl-sm' : ''}`
          }`}
        >
          {/* Anteprima messaggio citato */}
          {message.replyToContent && replyToSenderLabel && (
            <button type="button" disabled={!onOpenReply} onClick={event=>{event.stopPropagation();onOpenReply?.()}} aria-label={t('chat.history.openReply')} className={`w-full text-left flex gap-2 mb-2 rounded-lg p-2 ${
              isOwn ? 'bg-purple-700/30' : 'bg-gray-100 dark:bg-amoled-muted'
            }`}>
              <div className={`w-0.5 rounded-full self-stretch shrink-0 ${
                isOwn ? 'bg-purple-200' : 'bg-purple-500'
              }`} />
              <div className="min-w-0">
                <p className={`text-xs font-semibold mb-0.5 ${
                  isOwn ? 'text-purple-200' : 'text-purple-600 dark:text-purple-400'
                }`}>{replyToSenderLabel}</p>
                <p className={`text-xs truncate leading-snug ${
                  isOwn ? 'text-purple-100/70' : 'text-gray-500 dark:text-gray-400'
                }`}>{message.replyToContent}</p>
              </div>
            </button>
          )}

          {/* Media E2EE: stato decrypt / errore integrità */}
          {mediaError && (
            <span className="flex items-center gap-1.5 text-xs italic text-red-500 dark:text-red-400 mb-2">
              <Icon name="alert" className="w-3.5 h-3.5 shrink-0" /> {mediaError}
            </span>
          )}
          {/* Stato "sto decifrando": skeleton per immagini/video (tiene il layout,
              niente salto quando arriva), riga di testo per audio/file. */}
          {mediaPending && (mediaType === 'image' || mediaType === 'video') ? (
            <div className="mb-2 w-40 h-28 max-w-full rounded-lg bg-gray-200 dark:bg-amoled-muted animate-pulse flex items-center justify-center">
              <Icon name="lock" className="w-4 h-4 text-gray-400 dark:text-gray-500" />
            </div>
          ) : mediaPending ? (
            <span className="flex items-center gap-1.5 text-xs italic text-gray-500 dark:text-gray-400 mb-2 animate-pulse">
              <Icon name="lock" className="w-3.5 h-3.5 shrink-0" /> {t('chat.bubble.decrypting')}
            </span>
          ) : null}
          {/* Consenso per media E2EE non ancora decifrati (messaggi ricevuti) */}
          {isEncryptedMedia && !mediaConsented && (
            <button
              onClick={() => setMediaConsented(true)}
              className="inline-flex items-center gap-1.5 text-xs text-purple-500 dark:text-purple-400 underline underline-offset-2 hover:text-purple-700 dark:hover:text-purple-300 transition-colors mb-2"
            >
              <Icon name="lock" className="w-3.5 h-3.5 shrink-0" />{' '}
              {t(
                mediaType === 'image'
                  ? 'chat.bubble.loadEncrypted.image'
                  : mediaType === 'audio'
                    ? 'chat.bubble.loadEncrypted.audio'
                    : mediaType === 'video'
                      ? 'chat.bubble.loadEncrypted.video'
                      : 'chat.bubble.loadEncrypted.file',
              )}
            </button>
          )}

          {/* Immagine media (da upload NIP-96) */}
          {safeMediaUrl && mediaType === 'image' && (
            mediaConsented ? (
              // Niente <a target="_blank"> sul blob: aprire l'immagine come
              // documento top-level eseguirebbe uno script se il MIME fosse
              // SVG/HTML (stored XSS same-origin). Il MIME è già sanitizzato a
              // raster in decryptMediaToBlob; qui evitiamo comunque la
              // navigazione top-level e mostriamo solo <img> (mai attivo).
              <img
                src={safeMediaUrl}
                alt={t('chat.media.image')}
                referrerPolicy="no-referrer"
                onClick={() => setLightbox(true)}
                className="rounded-lg mb-2 max-w-full cursor-zoom-in hover:opacity-90 transition-opacity"
              />
            ) : (
              <button
                onClick={() => setMediaConsented(true)}
                className="inline-flex items-center gap-1 text-xs text-purple-500 dark:text-purple-400 underline underline-offset-2 hover:text-purple-700 dark:hover:text-purple-300 transition-colors mb-2"
                title={safeMediaUrl}
              >
                <Icon name="image" className="w-3.5 h-3.5" /> {t('chat.bubble.loadImage')}
              </button>
            )
          )}

          {/* Audio */}
          {safeMediaUrl && mediaType === 'audio' && (
            mediaConsented ? (
              <VoiceAudioPlayer src={safeMediaUrl} speedLabel={t('chat.bubble.audioSpeed')} />
            ) : (
              <button
                onClick={() => setMediaConsented(true)}
                className="inline-flex items-center gap-1.5 text-xs text-purple-500 dark:text-purple-400 underline underline-offset-2 hover:text-purple-700 dark:hover:text-purple-300 transition-colors mb-2"
              >
                <Icon name="music" className="w-3.5 h-3.5" /> {t('chat.bubble.loadAudio')}
              </button>
            )
          )}

          {/* Video */}
          {safeMediaUrl && mediaType === 'video' && (
            mediaConsented ? (
              <video
                controls
                playsInline
                src={safeMediaUrl}
                className="rounded-lg mb-2 max-w-full"
                style={{ maxHeight: '300px' }}
              />
            ) : (
              <button
                onClick={() => setMediaConsented(true)}
                className="inline-flex items-center gap-1.5 text-xs text-purple-500 dark:text-purple-400 underline underline-offset-2 hover:text-purple-700 dark:hover:text-purple-300 transition-colors mb-2"
              >
                <Icon name="video" className="w-3.5 h-3.5" /> {t('chat.bubble.loadVideo')}
              </button>
            )
          )}

          {/* File generico */}
          {safeMediaUrl && mediaType === 'file' && (
            // download, MAI target="_blank": un blob aperto come documento
            // top-level (es. text/html) eredita l'origine Flectos → stored XSS.
            // Con `download` il browser salva il file, non lo renderizza.
            <a
              href={safeMediaUrl}
              download={fileNameFromUrl(safeMediaUrl)}
              rel="noopener noreferrer"
              className={`flex items-center gap-2 mb-2 px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                isOwn
                  ? 'bg-purple-700/40 text-purple-100 hover:bg-purple-700/60'
                  : 'bg-gray-100 dark:bg-amoled-muted text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-elevated'
              }`}
            >
              <Icon name="clip" className="w-4 h-4 shrink-0" />
              <span className="truncate">{fileNameFromUrl(safeMediaUrl)}</span>
              <Icon name="download" className="w-3.5 h-3.5 shrink-0 opacity-70" />
            </a>
          )}

          {/* URL non valido, solo per media legacy in chiaro. Per i media cifrati
              safeMediaUrl è null anche solo perché non ancora decifrato/consentito:
              in quel caso lo stato è già mostrato da consenso/spinner/errore sopra,
              e questo messaggio sarebbe fuorviante. */}
          {mediaUrl && !safeMediaUrl && !isEncryptedMedia && (
            <span className="block text-xs italic text-gray-500 dark:text-gray-400 mb-2">
              {t('chat.bubble.mediaRemoved')}
            </span>
          )}

          {/* Posizione (geo: URI nel content) → card dedicata, altrimenti Markdown.
              Rileva anche i geo: URI in arrivo da client Nostr esterni. */}
          {content && (
            parseShareMessage(content) ? (
              <DriveShareCard content={content} isOwn={isOwn} />
            ) : parseGeoUri(content) ? (
              <LocationCard content={content} isOwn={isOwn} />
            ) : (
              // select-text sovrascrive il select-none del bubble: il TESTO è
              // selezionabile (copiare una parola o parte del messaggio) mentre
              // media/controlli restano non selezionabili.
              <div className={`text-sm leading-relaxed break-words bubble-md select-text cursor-text ${isOwn ? 'bubble-md-sent' : 'bubble-md-received'}`}>
                {highlightQuery && content.toLowerCase().includes(highlightQuery.toLowerCase()) ? (
                  renderHighlightedText(content, highlightQuery, isOwn)
                ) : (
                  <Suspense fallback={<p className="whitespace-pre-wrap">{content}</p>}>
                    <MarkdownMessage content={content} components={markdownComponents} />
                  </Suspense>
                )}
              </div>
            )
          )}

          {/* Orario + stato invio. La spunta singola = "inviato": un messaggio
              proprio presente qui è già stato accettato da almeno un relay
              (publish risolve sull'OK NIP-01, o è tornato via echo del relay).
              "Consegnato/letto" richiederebbe ricevute applicative, fuori scope. */}
          <p className={`text-xs mt-1 text-right flex items-center justify-end gap-1 ${
            isOwn ? 'text-purple-100' : 'text-gray-500 dark:text-gray-400'
          }`}>
            <span>{time}</span>
            {isOwn && (
              message.sendState === 'failed' ? (
                <button
                  onClick={onRetry}
                  className="inline-flex items-center gap-1 font-medium text-red-200 hover:text-white transition-colors"
                  title={t('chat.bubble.retryTitle')}
                  aria-label={t('chat.bubble.retryAria')}
                >
                  <Icon name="alert" className="w-3.5 h-3.5" /> {t('chat.bubble.retry')}
                </button>
              ) : (
                <span aria-label={t('chat.bubble.sent')} title={t('chat.bubble.sent')} className="leading-none">
                  <Icon name="check" className="w-3.5 h-3.5" />
                </span>
              )
            )}
          </p>

          {/* Reazioni (NIP-25). In un DM al massimo due (tu + peer). */}
          {reactionEntries.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1">
              {reactionEntries.map(([sender, emoji]) => (
                <span
                  key={sender}
                  title={t(
                    sender === myPubkey
                      ? 'chat.bubble.reaction.mine'
                      : 'chat.bubble.reaction.contact',
                  )}
                  className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-xs leading-none ${
                    sender === myPubkey
                      ? (isOwn ? 'bg-purple-700/50' : 'bg-purple-100 dark:bg-purple-900/40')
                      : (isOwn ? 'bg-purple-800/40' : 'bg-gray-100 dark:bg-amoled-muted')
                  }`}
                >
                  {emoji}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Bottone opzioni, lato destro per i messaggi altrui */}
        {!isOwn && (
          <button
            onClick={handleOptionsButton}
            className="self-center ml-1 w-6 h-6 touch:w-9 touch:h-9 rounded-md flex items-center justify-center text-gray-400 dark:text-gray-500 opacity-0 group-hover:opacity-100 focus:opacity-100 touch:opacity-60 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-amoled-elevated transition-all shrink-0"
            aria-label={t('chat.bubble.options')}
            aria-haspopup="true"
            aria-expanded={!!menuPos}
          >
            <Icon name="dots" className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Context menu. Portal su document.body: il container dei messaggi ha
          `contain: layout` (perf digitazione), che lo rende containing block per
          i discendenti position:fixed, senza portal, menu/modali/lightbox vengono
          posizionati rispetto al contenuto scrollato, quindi FUORI schermo (la
          chat è sempre scrollata in fondo). Stessa ragione per DeliveryDetails e
          lightbox qui sotto. Non rimuovere il portal. */}
      {menuPos && createPortal(
        <div
          ref={menuRef}
          className="fixed z-50 bg-white dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-xl shadow-xl py-1 min-w-[180px]"
          style={{
            left: Math.max(8, Math.min(menuPos.x, window.innerWidth - 196)),
            top: Math.max(8, Math.min(menuPos.y, window.innerHeight - menuHeight)),
          }}
        >
          {hasReact && (
            <div className="flex justify-between px-2 py-1.5 border-b border-gray-100 dark:border-amoled-border">
              {QUICK_REACTIONS.map(emoji => (
                <button
                  key={emoji}
                  onClick={() => handleReactClick(emoji)}
                  className="w-8 h-8 rounded-full text-lg flex items-center justify-center hover:bg-gray-100 dark:hover:bg-amoled-muted transition-colors"
                  aria-label={t('chat.bubble.reactWith', { emoji })}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => { setMenuPos(null); setShowDelivery(true) }}
            className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
          >
            <Icon name="link" className="w-4 h-4 shrink-0" />
            <span>{t('chat.bubble.delivery')}</span>
          </button>
          {content && (
            <button
              onClick={handleCopy}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <Icon name="copy" className="w-4 h-4 shrink-0" />
              <span>{t('chat.bubble.copyText')}</span>
            </button>
          )}
          {hasReply && (
            <button
              onClick={handleReply}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <Icon name="reply" className="w-4 h-4 shrink-0" />
              <span>{t('chat.bubble.reply')}</span>
            </button>
          )}
          {hasForward && (
            <button
              onClick={handleForward}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <Icon name="forward" className="w-4 h-4 shrink-0" />
              <span>{t('chat.bubble.forward')}</span>
            </button>
          )}
          {hasDelete && (
            <>
              <div className="my-1 border-t border-gray-100 dark:border-amoled-border" />
              {confirmDelete ? (
                <div className="px-4 py-3 space-y-2">
                  <p className="text-xs text-gray-500 dark:text-gray-400">{t('chat.bubble.deleteConfirm')}</p>
                  <div className="flex gap-2">
                    <button
                      onClick={handleDelete}
                      className="flex-1 py-1.5 text-xs rounded-lg bg-red-500 text-white hover:bg-red-600 active:bg-red-700 transition-colors font-medium"
                    >
                      {t('chat.bubble.delete')}
                    </button>
                    <button
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-amoled-muted text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors"
                    >
                      {t('chat.bubble.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-left"
                >
                  <Icon name="trash" className="w-4 h-4 shrink-0" />
                  <span>{t('chat.bubble.delete')}</span>
                </button>
              )}
            </>
          )}
          {hasDeleteEveryone && (
            <button
              onClick={handleDeleteForEveryone}
              title={t('chat.bubble.deleteEveryone.title')}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-left"
            >
              <Icon name="trash" className="w-4 h-4 shrink-0" />
              <span>{t('chat.bubble.deleteEveryone')}</span>
            </button>
          )}
        </div>,
        document.body
      )}

      {/* Lightbox in-page: ingrandisce l'immagine SENZA navigare al blob: (che
          eseguirebbe script se fosse un documento attivo). Il blob è già
          sanitizzato a raster in decryptMediaToBlob (#2); qui resta un <img>,
          mai un documento top-level. Click ovunque per chiudere. */}
      {showDelivery && createPortal(
        <DeliveryDetails messageId={id} isOwn={isOwn} onClose={() => setShowDelivery(false)} />,
        document.body
      )}

      {lightbox && safeMediaUrl && createPortal(
        <ImageLightbox
          src={safeMediaUrl}
          alt={t('chat.media.image')}
          label={t('chat.bubble.lightbox')}
          onClose={() => setLightbox(false)}
        />,
        document.body
      )}
    </>
  )
}

/**
 * Ingrandimento immagine. Si chiude con un clic ovunque o con Esc; il focus
 * entra all'apertura e torna dov'era alla chiusura (useDialogFocus): prima
 * con la tastiera ci si restava chiusi dentro.
 */
function ImageLightbox({ src, alt, label, onClose }: { src: string; alt: string; label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref, onClose)
  return (
    <div
      ref={ref}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4 cursor-zoom-out focus:outline-none"
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        className="max-w-full max-h-full object-contain rounded-lg"
      />
    </div>
  )
}
