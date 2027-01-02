import {hasMessageTime} from '../../lib/chat/messageOrder'
import { findMentionRanges } from '../../lib/chat/mentions'
import { Children, cloneElement, isValidElement, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { copyText } from '../../lib/clipboard'
import { format } from 'date-fns'
// Le due lingue di date-fns: l'orario era formattato sempre in italiano.
import { enUS as dataEn, it as dataIt } from 'date-fns/locale'
import type { DecryptedMessage } from '../../types/nostr'
import { parseGeoUri } from '../../lib/geo/geohash'
import {
  classifyMediaType,
  decryptMediaForDisplay,
  extensionBadgeOf,
  formatAttachmentSize,
  isRiskyAttachmentExtension,
  sanitizeAttachmentName,
  type DecryptedMediaEntry,
} from '../../lib/media/mediaCrypto'
import { LocationCard } from './LocationCard'
import { ImageLightbox } from './ImageLightbox'
import { DriveShareCard, parseShareMessage } from './DriveShareCard'
import { Icon } from '../ui/Icon'
import { DeliveryDetails } from './DeliveryDetails'
import { useTranslation } from '../../i18n'
import { useMessaggio, daErrore } from '../../i18n/messaggio'
import { buildWaveformBars, formatAudioTime } from '../../lib/media/voiceWaveform'
import { resolveFallbackMediaUrls } from '../../lib/nostr/blossomFallback'

const MarkdownMessage = lazy(() => import('./MarkdownMessage'))

interface Props {
  message: DecryptedMessage
  replyToSenderLabel?: string
  /** Reazioni sul messaggio: senderPubkey → emoji. */
  reactions?: Record<string, string>
  /** Pubkey dell'utente corrente (per evidenziare la propria reazione). */
  myPubkey?: string
  onForward?: (message: DecryptedMessage) => void
  onDelete?: (id: string) => void
  onReply?: (message: DecryptedMessage) => void
  onOpenReply?: () => void
  onReact?: (emoji: string) => void
  isPinned?: boolean
  onTogglePin?: () => void
  /** Elimina per tutti (best-effort, NIP-09): presente solo sui messaggi propri. */
  onDeleteForEveryone?: () => void
  /** Ripubblica un messaggio proprio fallito (outbox). Presente solo se sendState==='failed'. */
  onRetry?: () => void
  /** True se questo messaggio continua un gruppo dello stesso mittente (angolo top
   *  squadrato + spaziatura ridotta gestita dal contenitore). */
  grouped?: boolean
  /** Termine attivo nella ricerca in-chat da evidenziare nel testo della bolla. */
  highlightQuery?: string
  /** Modalità selezione multipla attiva nella conversazione. */
  selectionMode?: boolean
  isSelected?: boolean
  onToggleSelect?: () => void
  onStartSelect?: () => void
  /** Nomi dei membri del gruppo da evidenziare quando compaiono come `@Nome`. */
  mentionNames?: string[]
  /** True only for newly appended live messages (plays entrance animation once). */
  animateEnter?: boolean
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('button, a, audio, video, img, input, textarea'))
}

function renderTextWithMentions(text: string, mentionNames: readonly string[], isOwn: boolean): React.ReactNode {
  const ranges = findMentionRanges(text, mentionNames)
  if (ranges.length === 0) return text
  const mentionClass = isOwn
    ? 'font-semibold bg-white/20 rounded px-1'
    : 'font-semibold text-primary dark:text-purple-300 bg-primary/10 dark:bg-purple-500/20 rounded px-1'
  const nodes: React.ReactNode[] = []
  let cursor = 0
  for (let i = 0; i < ranges.length; i++) {
    const r = ranges[i]
    if (r.start > cursor) nodes.push(text.slice(cursor, r.start))
    nodes.push(
      <span key={i} className={mentionClass}>
        {text.slice(r.start, r.end)}
      </span>,
    )
    cursor = r.end
  }
  if (cursor < text.length) nodes.push(text.slice(cursor))
  return nodes
}

function decorateMentionChildren(
  children: React.ReactNode,
  mentionNames: readonly string[] | undefined,
  isOwn: boolean,
): React.ReactNode {
  if (!mentionNames || mentionNames.length === 0) return children
  return Children.map(children, (child) => {
    if (typeof child === 'string') return renderTextWithMentions(child, mentionNames, isOwn)
    if (isValidElement<{ children?: React.ReactNode }>(child)) {
      if (child.type === 'a' || child.type === 'code' || child.props.children == null) return child
      return cloneElement(child, {
        children: decorateMentionChildren(child.props.children, mentionNames, isOwn),
      })
    }
    return child
  })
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

function VoiceAudioPlayer({ src, speedLabel, isOwn }: { src: string; speedLabel: string; isOwn: boolean }) {
  const { t } = useTranslation()
  const audioRef = useRef<HTMLAudioElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [speedIdx, setSpeedIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const speed = AUDIO_SPEEDS[speedIdx]
  const bars = useMemo(() => buildWaveformBars(src, 24), [src])

  useEffect(() => {
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
  }, [src])

  const ratio = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0

  const togglePlay = () => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) {
      el.playbackRate = speed
      void el.play().catch(() => {})
    } else {
      el.pause()
    }
  }

  const seekTo = (nextTime: number) => {
    const el = audioRef.current
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return
    const clamped = Math.min(el.duration, Math.max(0, nextTime))
    el.currentTime = clamped
    setCurrentTime(clamped)
  }

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation()
    const el = audioRef.current
    const track = trackRef.current
    if (!el || !track || !Number.isFinite(el.duration) || el.duration <= 0) return
    const rect = track.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    seekTo(pct * el.duration)
  }

  const handleTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      seekTo(currentTime + 5)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      seekTo(currentTime - 5)
    }
  }

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % AUDIO_SPEEDS.length
    setSpeedIdx(nextIdx)
    if (audioRef.current) audioRef.current.playbackRate = AUDIO_SPEEDS[nextIdx]
  }

  return (
    <div
      className={`mb-2 flex items-center gap-2.5 px-2.5 py-2 rounded-xl w-full min-w-[200px] sm:min-w-[220px] max-w-[300px] ${
        isOwn
          ? 'bg-white/12'
          : 'bg-obsidian-tint/75 dark:bg-white/[0.06] border border-obsidian-line/60 dark:border-white/10'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          setDuration(Number.isFinite(d) && d > 0 ? d : 0)
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration
          setDuration(Number.isFinite(d) && d > 0 ? d : 0)
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime)
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0 && d !== duration) setDuration(d)
        }}
        onPlay={(e) => {
          e.currentTarget.playbackRate = speed
          setPlaying(true)
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setCurrentTime(0)
        }}
      />
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); togglePlay() }}
        aria-label={playing ? t('chat.audio.pause') : t('chat.audio.play')}
        className={`w-9 h-9 touch:w-11 touch:h-11 rounded-full shrink-0 flex items-center justify-center press-scale transition-colors ${
          isOwn
            ? 'bg-white/20 hover:bg-white/30 text-white'
            : 'bg-primary/15 dark:bg-purple-500/20 hover:bg-primary/25 dark:hover:bg-purple-500/30 text-primary dark:text-purple-300'
        }`}
      >
        <Icon name={playing ? 'pause' : 'play'} className="w-4 h-4" />
      </button>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={t('chat.audio.seek')}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.round(duration || 0))}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleTrackClick}
          onKeyDown={handleTrackKeyDown}
          className="h-6 flex items-center gap-[2px] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded"
        >
          {bars.map((amp, i) => {
            const filled = (i + 0.5) / bars.length <= ratio
            return (
              <span
                key={i}
                className={`flex-1 min-w-[2px] max-w-[4px] rounded-full transition-colors duration-100 ${
                  filled
                    ? (isOwn ? 'bg-white' : 'bg-primary dark:bg-purple-400')
                    : (isOwn ? 'bg-white/35' : 'bg-gray-300 dark:bg-white/20')
                }`}
                style={{ height: `${Math.round(amp * 20)}px` }}
              />
            )
          })}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[11px] tabular-nums leading-none ${isOwn ? 'text-purple-100' : 'text-gray-500 dark:text-gray-400'}`}>
            {formatAudioTime(playing || currentTime > 0 ? currentTime : duration)}
          </span>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); cycleSpeed() }}
            aria-label={speedLabel}
            title={speedLabel}
            className={`shrink-0 px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums leading-none press-scale transition ${
              isOwn
                ? 'bg-white/20 hover:bg-white/30 text-white'
                : 'bg-black/10 dark:bg-white/15 hover:bg-black/20 dark:hover:bg-white/25 text-gray-700 dark:text-gray-200'
            }`}
          >
            {speed}×
          </button>
        </div>
      </div>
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

function fileNameFromUrl(url: string, fallbackMime?: string): string {
  try {
    const parts = new URL(url).pathname.split('/')
    const raw = parts[parts.length - 1] ?? ''
    let decoded = raw
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      decoded = raw
    }
    return sanitizeAttachmentName(decoded, fallbackMime)
  } catch {
    return sanitizeAttachmentName('', fallbackMime)
  }
}

// Immagine inline da Markdown: non caricata automaticamente per evitare
// IP leak tramite tracking pixel inviati da mittenti malevoli.
// L'utente decide esplicitamente se caricare ogni immagine.
function InlineImage({ src, alt, isOwn }: { src?: string; alt?: string; isOwn?: boolean }) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState(false)

  if (!src || !isSafeUrl(src)) {
    return (
      <span className={`inline-flex items-center gap-1 text-xs italic ${isOwn ? 'text-purple-100' : 'text-gray-500 dark:text-gray-400'}`}>
        <Icon name="image" className="w-3.5 h-3.5" /> {t('chat.bubble.imageRemoved')}
      </span>
    )
  }
  if (!loaded) {
    return (
      <button
        onClick={() => setLoaded(true)}
        className={`inline-flex items-center gap-1 text-xs underline underline-offset-2 transition-colors ${
          isOwn
            ? 'text-white hover:text-purple-100'
            : 'text-purple-500 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300'
        }`}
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

export function MessageBubble({ message, replyToSenderLabel, reactions, myPubkey, onForward, onDelete, onReply, onOpenReply, onReact, isPinned, onTogglePin, onDeleteForEveryone, onRetry, grouped, highlightQuery, selectionMode, isSelected, onToggleSelect, onStartSelect, mentionNames, animateEnter }: Props) {
  const { t, locale } = useTranslation()
  const { content, createdAt, isOwn, mediaUrl, mediaType, id, mediaKey, mediaNonce, mediaHash, mediaMime, mediaName, mediaSize } = message
  const initialMediaType = mediaMime ? classifyMediaType(mediaMime) : mediaType
  // 24 ore in italiano, 12 con AM/PM in inglese (GLOSSARIO-i18n.md §4.4: la
  // variante scelta è en-US). Il formato è una proprietà della LINGUA, non del
  // messaggio: `HH:mm` in un'interfaccia inglese si legge, ma non è la forma
  // che un anglofono si aspetta.
  const time = !hasMessageTime(message) ? t('search.unknownDate') : format(createdAt * 1000, locale === 'it' ? 'HH:mm' : 'h:mm a', {
    locale: locale === 'it' ? dataIt : dataEn,
  })

  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // I messaggi propri (isOwn) hanno mediaUrl che abbiamo caricato noi: consenso implicito
  // solo per anteprime leggere (image/audio/video). I file generici (PDF, archivi, binari)
  // si scaricano solo al tap esplicito per non occupare banda/RAM all'apertura della chat.
  const [mediaConsented, setMediaConsented] = useState(() => message.isOwn && initialMediaType !== 'file')
  const [showDelivery, setShowDelivery] = useState(false)
  const [lightbox, setLightbox] = useState(false) // ingrandimento immagine in-page (no nav top-level, #2)
  const [riskyConfirmOpen, setRiskyConfirmOpen] = useState(false)
  const [riskyConfirmed, setRiskyConfirmed] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoDownloadRef = useRef(false)
  const swipeRef = useRef<{ startX: number; startY: number; swiping: boolean; triggered: boolean; moved: boolean } | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null)
  const lastTouchReactAtRef = useRef(0)
  const [swipeOffset, setSwipeOffset] = useState(0)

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
    if (selectionMode) {
      e.preventDefault()
      return
    }
    e.preventDefault()
    openMenu(e.clientX, e.clientY)
  }

  const handleOptionsButton = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    openMenu(rect.left, rect.bottom + 4)
  }

  const clearLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0]
    swipeRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      swiping: false,
      triggered: false,
      moved: false,
    }
    if (selectionMode) return
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null
      // Se l'utente sta selezionando testo (press+drag), lascia fare la selezione
      // nativa invece di aprire il menu opzioni sopra di essa.
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.toString().length > 0) return
      openMenu(touch.clientX, touch.clientY)
    }, 500)
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = swipeRef.current
    if (!st) return
    const touch = e.touches[0]
    const dx = touch.clientX - st.startX
    const dy = touch.clientY - st.startY
    if (Math.hypot(dx, dy) > 8) {
      st.moved = true
      clearLongPress()
    }
    if (!selectionMode && onReply && dx > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.toString().length > 0) return
      st.swiping = true
      const next = Math.min(72, dx * 0.75)
      setSwipeOffset(next)
      if (next >= 56 && !st.triggered) {
        st.triggered = true
        try { navigator.vibrate?.(10) } catch { /* ignore */ }
      }
    }
  }

  const handleTouchEnd = (e: React.TouchEvent) => {
    clearLongPress()
    const st = swipeRef.current
    swipeRef.current = null
    setSwipeOffset(0)
    if (!st) return
    if (st.triggered) {
      onReply?.(message)
      return
    }
    if (!st.moved && !st.swiping && !selectionMode && onReact && !isInteractiveTarget(e.target)) {
      const now = Date.now()
      const prev = lastTapRef.current
      const x = e.changedTouches[0]?.clientX ?? st.startX
      const y = e.changedTouches[0]?.clientY ?? st.startY
      if (prev && now - prev.time < 300 && Math.hypot(x - prev.x, y - prev.y) < 28) {
        lastTapRef.current = null
        lastTouchReactAtRef.current = now
        onReact('❤️')
      } else {
        lastTapRef.current = { time: now, x, y }
      }
    }
  }

  const handleTouchCancel = () => {
    clearLongPress()
    swipeRef.current = null
    setSwipeOffset(0)
  }

  const handleRowClick = (e: React.MouseEvent) => {
    if (!selectionMode) return
    e.preventDefault()
    e.stopPropagation()
    onToggleSelect?.()
  }

  const handleBubbleDoubleClick = (e: React.MouseEvent) => {
    if (selectionMode || !onReact || isInteractiveTarget(e.target)) return
    if (Date.now() - lastTouchReactAtRef.current <= 400) return
    onReact('❤️')
  }

  const handleCopy = () => {
    void copyText(content)
    setMenuPos(null)
  }

  const handleForward = () => {
    onForward?.(message)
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

  const handleTogglePin = () => {
    setMenuPos(null)
    onTogglePin?.()
  }

  const hasForward = Boolean(onForward && (content || isSafeUrl(mediaUrl)))
  const hasReply = Boolean(onReply)
  const hasPin = Boolean(onTogglePin)
  const hasSelect = Boolean(onStartSelect)
  const hasDelete = Boolean(onDelete)
  const hasReact = Boolean(onReact)
  const hasDeleteEveryone = Boolean(onDeleteForEveryone)
  const menuItemCount = 1 + (content ? 1 : 0) + (hasReply ? 1 : 0) + (hasForward ? 1 : 0) + (hasPin ? 1 : 0) + (hasSelect ? 1 : 0) + (hasDelete ? 1 : 0) + (hasDeleteEveryone ? 1 : 0)
  const menuHeight = menuItemCount * 44 + (hasReact ? 52 : 0) + 16

  // Emoji delle reazioni presenti (in un DM: al massimo tu + peer). Evidenzia la propria.
  const reactionEntries = reactions ? Object.entries(reactions) : []

  // Valida mediaUrl prima di renderizzare elementi media
  const remoteMediaUrl = isSafeUrl(mediaUrl) ? mediaUrl : null

  // Media E2EE (kind:15): il file remoto è ciphertext. Al consenso dell'utente
  // (o subito per le anteprime proprie) lo scarichiamo, verifichiamo lo SHA-256
  // contro il tag "x" e lo decifriamo in un object URL locale. I renderer
  // sottostanti (<img>/<audio>/<video>/<a>) ricevono il blob: URL decifrato.
  const isEncryptedMedia = Boolean(remoteMediaUrl && mediaKey && mediaNonce)
  const [decryptedMedia, setDecryptedMedia] = useState<DecryptedMediaEntry | null>(null)
  const [mediaError, setMediaError] = useMessaggio()
  useEffect(() => {
    if (!isEncryptedMedia || !mediaConsented || decryptedMedia) return
    let cancelled = false
    decryptMediaForDisplay(
      remoteMediaUrl!,
      mediaKey!,
      mediaNonce!,
      mediaHash ?? '',
      mediaMime ?? '',
      mediaHash ? () => resolveFallbackMediaUrls(remoteMediaUrl!, mediaHash, message.senderPubkey) : undefined,
    )
      .then(entry => {
        if (cancelled) return
        setDecryptedMedia(entry)
        if (autoDownloadRef.current && classifyMediaType(entry.safeMime) === 'file') {
          autoDownloadRef.current = false
          const targetName = mediaName
            ? sanitizeAttachmentName(mediaName, entry.safeMime)
            : sanitizeAttachmentName('', entry.safeMime)
          const a = document.createElement('a')
          a.href = entry.url
          a.download = targetName
          a.rel = 'noopener noreferrer'
          a.click()
        } else {
          autoDownloadRef.current = false
        }
      })
      .catch(e => {
        autoDownloadRef.current = false
        if (!cancelled) setMediaError(
          daErrore(e, 'chat.bubble.decryptFailed'),
        )
      })
    return () => { cancelled = true }
  }, [isEncryptedMedia, mediaConsented, decryptedMedia, remoteMediaUrl, mediaKey, mediaNonce, mediaHash, mediaMime, mediaName, message.senderPubkey, setMediaError])

  // URL effettivo per il rendering: blob decifrato per i media E2EE (null finché
  // il decrypt non è pronto → resta visibile il bottone/spinner), URL remoto per
  // i media legacy in chiaro.
  const decryptedUrl = decryptedMedia?.url ?? null
  const safeMediaUrl = isEncryptedMedia ? decryptedUrl : remoteMediaUrl
  const mediaPending = isEncryptedMedia && mediaConsented && !decryptedUrl && !mediaError
  const effectiveMime = decryptedMedia?.safeMime ?? mediaMime
  const effectiveMediaType = decryptedMedia
    ? classifyMediaType(decryptedMedia.safeMime)
    : initialMediaType
  const displaySize = decryptedMedia?.size ?? mediaSize
  const downloadName = mediaName
    ? sanitizeAttachmentName(mediaName, effectiveMime)
    : isEncryptedMedia
      ? sanitizeAttachmentName('', effectiveMime)
      : fileNameFromUrl(remoteMediaUrl ?? '', effectiveMime)
  const fileBadge = extensionBadgeOf(downloadName, effectiveMime)
  const isRiskyFile = effectiveMediaType === 'file' && isRiskyAttachmentExtension(downloadName, effectiveMime)
  const needsRiskyConfirm = !isOwn && isRiskyFile && !riskyConfirmed

  const handleConfirmRiskyDownload = () => {
    setRiskyConfirmed(true)
    setRiskyConfirmOpen(false)
    if (isEncryptedMedia && !mediaConsented) {
      autoDownloadRef.current = true
      setMediaError(null)
      setMediaConsented(true)
    } else if (safeMediaUrl) {
      const a = document.createElement('a')
      a.href = safeMediaUrl
      a.download = downloadName
      a.rel = 'noopener noreferrer'
      a.click()
    }
  }

  // components deve essere stabile (useMemo) per evitare che ReactMarkdown
  // smontimRemontare InlineImage ad ogni re-render, perdendone lo state `loaded`.
  const markdownComponents = useMemo(() => ({
    img: (props: { src?: string; alt?: string }) => <InlineImage src={props.src} alt={props.alt} isOwn={isOwn} />,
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
      <p className="mb-1 last:mb-0 whitespace-pre-wrap">{decorateMentionChildren(children, mentionNames, isOwn)}</p>
    ),
    strong: ({ children }: { children?: React.ReactNode }) => <strong className="font-bold">{children}</strong>,
    em: ({ children }: { children?: React.ReactNode }) => <em className="italic">{children}</em>,
    del: ({ children }: { children?: React.ReactNode }) => <del className="line-through opacity-70">{children}</del>,
    h1: ({ children }: { children?: React.ReactNode }) => <p className="font-bold text-base mb-1">{children}</p>,
    h2: ({ children }: { children?: React.ReactNode }) => <p className="font-bold text-sm mb-1">{children}</p>,
    h3: ({ children }: { children?: React.ReactNode }) => <p className="font-semibold text-sm mb-0.5">{children}</p>,
    ul: ({ children }: { children?: React.ReactNode }) => <ul className="list-disc list-inside my-1 space-y-0.5">{children}</ul>,
    ol: ({ children }: { children?: React.ReactNode }) => <ol className="list-decimal list-inside my-1 space-y-0.5">{children}</ol>,
    li: ({ children }: { children?: React.ReactNode }) => <li className="text-sm">{decorateMentionChildren(children, mentionNames, isOwn)}</li>,
    blockquote: ({ children }: { children?: React.ReactNode }) => (
      <blockquote
        className={`border-l-2 pl-3 my-1 italic opacity-80 ${
          isOwn ? 'border-purple-300' : 'border-gray-300 dark:border-gray-600'
        }`}
      >
        {decorateMentionChildren(children, mentionNames, isOwn)}
      </blockquote>
    ),
    hr: () => (
      <hr className={`my-2 border-t ${isOwn ? 'border-purple-400/40' : 'border-gray-200 dark:border-amoled-border'}`} />
    ),
  }), [isOwn, mentionNames])

  return (
    <>
      <div
        className={`relative flex ${isOwn ? 'justify-end' : 'justify-start'} group ${
          selectionMode ? 'cursor-pointer py-0.5 px-1 rounded-xl' : ''
        } ${isSelected ? 'bg-primary/10 dark:bg-purple-500/15 rounded-xl' : ''}`}
        onClick={handleRowClick}
        onContextMenu={handleContextMenu}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        {swipeOffset > 4 && (
          <span
            aria-hidden="true"
            className="absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none flex items-center justify-center w-7 h-7 rounded-full bg-primary/10 text-primary"
            style={{ opacity: Math.min(1, swipeOffset / 56) }}
          >
            <Icon name="reply" className="w-4 h-4" />
          </span>
        )}

        {selectionMode && (
          <span
            aria-hidden="true"
            className={`self-center mr-2 w-5 h-5 rounded-full border shrink-0 flex items-center justify-center transition-colors ${
              isSelected
                ? 'bg-primary border-primary text-white'
                : 'border-gray-300 dark:border-gray-600 bg-white dark:bg-amoled-surface'
            }`}
          >
            {isSelected && <Icon name="check" className="w-3 h-3" />}
          </span>
        )}

        <div
          className={`flex items-center flex-1 min-w-0 ${isOwn ? 'justify-end' : 'justify-start'} ${
            swipeOffset === 0 ? 'transition-transform duration-200 motion-reduce:transition-none' : ''
          }`}
          style={swipeOffset > 0 ? { transform: `translateX(${swipeOffset}px)` } : undefined}
        >
        {/* Bottone opzioni, lato sinistro per i messaggi propri */}
        {isOwn && !selectionMode && (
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
          onDoubleClick={handleBubbleDoubleClick}
          className={`max-w-[75%] rounded-2xl px-4 py-2 select-none ${
            animateEnter ? (isOwn ? 'motion-bubble-own' : 'motion-bubble-other') : ''
          } ${
            isOwn
              ? `bg-gradient-to-br from-primary to-primary-light text-white shadow-violet-sm rounded-br-sm${grouped ? ' rounded-tr-sm' : ''}`
              : `bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 rounded-bl-sm border border-obsidian-line/80 dark:border-amoled-border shadow-[0_2px_10px_-6px_rgba(46,16,101,0.16)] dark:shadow-none${grouped ? ' rounded-tl-sm' : ''}`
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
            <span className={`flex items-center gap-1.5 text-xs italic mb-2 ${isOwn ? 'text-red-100' : 'text-red-500 dark:text-red-400'}`}>
              <Icon name="alert" className="w-3.5 h-3.5 shrink-0" /> {mediaError}
            </span>
          )}
          {/* Stato "sto decifrando": skeleton per immagini/video (tiene il layout,
              niente salto quando arriva), riga di testo per audio/file. */}
          {mediaPending && (initialMediaType === 'image' || initialMediaType === 'video') ? (
            <div className="mb-2 w-40 h-28 max-w-full rounded-lg flectos-skeleton flex items-center justify-center">
              <Icon name="lock" className="w-4 h-4 text-gray-400 dark:text-gray-500" />
            </div>
          ) : mediaPending ? (
            <span className={`flex items-center gap-1.5 text-xs italic mb-2 animate-pulse ${isOwn ? 'text-purple-100' : 'text-gray-500 dark:text-gray-400'}`}>
              <Icon name="lock" className="w-3.5 h-3.5 shrink-0" /> {t('chat.bubble.decrypting')}
            </span>
          ) : null}
          {/* Consenso per media E2EE non ancora decifrati */}
          {isEncryptedMedia && !mediaConsented && (
            initialMediaType === 'file' ? (
              <div className="mb-2 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (needsRiskyConfirm) {
                      setRiskyConfirmOpen(true)
                      return
                    }
                    autoDownloadRef.current = true
                    setMediaError(null)
                    setMediaConsented(true)
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left transition-colors ${
                    isOwn
                      ? 'bg-purple-700/40 text-purple-100 hover:bg-purple-700/60'
                      : 'bg-gray-100 dark:bg-amoled-muted text-gray-800 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-amoled-elevated'
                  }`}
                >
                  <span className={`w-9 h-9 rounded-lg flex flex-col items-center justify-center shrink-0 ${
                    isRiskyFile
                      ? (isOwn ? 'bg-amber-300/25 text-amber-100' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300')
                      : (isOwn ? 'bg-white/15 text-white' : 'bg-primary/10 text-primary')
                  }`}>
                    <Icon name="clip" className="w-3.5 h-3.5" />
                    <span className="text-[8px] font-bold leading-none mt-0.5">{fileBadge}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">{downloadName}</span>
                    <span className={`flex items-center gap-1 text-[11px] ${isOwn ? 'text-purple-100/80' : 'text-gray-500 dark:text-gray-400'}`}>
                      <Icon name="lock" className="w-3 h-3 shrink-0" />
                      <span className="truncate">
                        {displaySize != null ? `${formatAttachmentSize(displaySize)} · ` : ''}
                        {t('chat.bubble.loadEncrypted.file')}
                      </span>
                    </span>
                  </span>
                  <Icon name="download" className="w-4 h-4 shrink-0 opacity-80" />
                </button>
                {isRiskyFile && (
                  <p className={`flex items-start gap-1.5 text-[11px] leading-snug px-1 ${isOwn ? 'text-amber-200' : 'text-amber-700 dark:text-amber-300'}`}>
                    <Icon name="alert" className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{t('chat.bubble.riskyFileWarning')}</span>
                  </p>
                )}
                {needsRiskyConfirm && riskyConfirmOpen && (
                  <div className={`flex items-center justify-end gap-2 px-1 pt-0.5`}>
                    <button
                      type="button"
                      onClick={() => setRiskyConfirmOpen(false)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                      isOwn
                        ? 'text-purple-100 hover:bg-white/15'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-amoled-elevated'
                    }`}
                    >
                      {t('chat.bubble.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRiskyDownload}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors"
                    >
                      {t('chat.bubble.downloadAnyway')}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={() => {
                  setMediaError(null)
                  setMediaConsented(true)
                }}
                className={`inline-flex items-center gap-1.5 text-xs underline underline-offset-2 transition-colors mb-2 ${
                  isOwn
                    ? 'text-white hover:text-purple-100'
                    : 'text-purple-500 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300'
                }`}
              >
                <Icon name="lock" className="w-3.5 h-3.5 shrink-0" />{' '}
                {t(
                  initialMediaType === 'image'
                    ? 'chat.bubble.loadEncrypted.image'
                    : initialMediaType === 'audio'
                      ? 'chat.bubble.loadEncrypted.audio'
                      : 'chat.bubble.loadEncrypted.video',
                )}
                {displaySize != null ? ` (${formatAttachmentSize(displaySize)})` : ''}
              </button>
            )
          )}

          {/* Immagine media (solo raster sicuro, mai SVG/HTML) */}
          {safeMediaUrl && effectiveMediaType === 'image' && (
            mediaConsented ? (
              // Niente <a target="_blank"> sul blob: aprire l'immagine come
              // documento top-level eseguirebbe uno script se il MIME fosse
              // SVG/HTML (stored XSS same-origin). Il MIME è già sanitizzato a
              // raster in decryptMediaToBlob; qui evitiamo comunque la
              // navigazione top-level e mostriamo solo <img> (mai attivo).
              <button
                type="button"
                onClick={() => { if (!selectionMode) setLightbox(true) }}
                aria-label={mediaName || t('chat.media.image')}
                className="block rounded-lg mb-2 max-w-full cursor-zoom-in hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-white/60"
              >
                <img
                  src={safeMediaUrl}
                  alt={mediaName || t('chat.media.image')}
                  referrerPolicy="no-referrer"
                  className="rounded-lg max-w-full block"
                />
              </button>
            ) : (
              <button
                onClick={() => setMediaConsented(true)}
                className={`inline-flex items-center gap-1 text-xs underline underline-offset-2 transition-colors mb-2 ${
                  isOwn
                    ? 'text-white hover:text-purple-100'
                    : 'text-purple-500 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300'
                }`}
                title={safeMediaUrl}
              >
                <Icon name="image" className="w-3.5 h-3.5" /> {t('chat.bubble.loadImage')}
              </button>
            )
          )}

          {/* Audio */}
          {safeMediaUrl && effectiveMediaType === 'audio' && (
            mediaConsented ? (
              <VoiceAudioPlayer src={safeMediaUrl} speedLabel={t('chat.bubble.audioSpeed')} isOwn={isOwn} />
            ) : (
              <button
                onClick={() => setMediaConsented(true)}
                className={`inline-flex items-center gap-1.5 text-xs underline underline-offset-2 transition-colors mb-2 ${
                  isOwn
                    ? 'text-white hover:text-purple-100'
                    : 'text-purple-500 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300'
                }`}
              >
                <Icon name="music" className="w-3.5 h-3.5" /> {t('chat.bubble.loadAudio')}
              </button>
            )
          )}

          {/* Video */}
          {safeMediaUrl && effectiveMediaType === 'video' && (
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
                className={`inline-flex items-center gap-1.5 text-xs underline underline-offset-2 transition-colors mb-2 ${
                  isOwn
                    ? 'text-white hover:text-purple-100'
                    : 'text-purple-500 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300'
                }`}
              >
                <Icon name="video" className="w-3.5 h-3.5" /> {t('chat.bubble.loadVideo')}
              </button>
            )
          )}

          {/* File generico (PDF, archivi, documenti, binari, tipi declassati): solo download diretto */}
          {safeMediaUrl && effectiveMediaType === 'file' && (
            // download, MAI target="_blank": un blob aperto come documento
            // top-level (es. text/html) eredita l'origine Flectos → stored XSS.
            // Con `download` il browser salva il file, non lo renderizza.
            <div className="mb-2 space-y-1.5">
              <a
                href={safeMediaUrl}
                download={downloadName}
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (needsRiskyConfirm) {
                    e.preventDefault()
                    setRiskyConfirmOpen(true)
                  }
                }}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isOwn
                    ? 'bg-purple-700/40 text-purple-100 hover:bg-purple-700/60'
                    : 'bg-gray-100 dark:bg-amoled-muted text-gray-800 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-amoled-elevated'
                }`}
              >
                <span className={`w-9 h-9 rounded-lg flex flex-col items-center justify-center shrink-0 ${
                  isRiskyFile
                    ? (isOwn ? 'bg-amber-300/25 text-amber-100' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300')
                    : (isOwn ? 'bg-white/15 text-white' : 'bg-primary/10 text-primary')
                }`}>
                  <Icon name="clip" className="w-3.5 h-3.5" />
                  <span className="text-[8px] font-bold leading-none mt-0.5">{fileBadge}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{downloadName}</span>
                  <span className={`block text-[11px] font-normal ${isOwn ? 'text-purple-100/80' : 'text-gray-500 dark:text-gray-400'}`}>
                    {displaySize != null ? `${formatAttachmentSize(displaySize)} · ` : ''}
                    {t('chat.bubble.downloadFile')}
                  </span>
                </span>
                <Icon name="download" className="w-4 h-4 shrink-0 opacity-80" />
              </a>
              {isRiskyFile && (
                <p className={`flex items-start gap-1.5 text-[11px] leading-snug px-1 ${isOwn ? 'text-amber-200' : 'text-amber-700 dark:text-amber-300'}`}>
                  <Icon name="alert" className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{t('chat.bubble.riskyFileWarning')}</span>
                </p>
              )}
              {needsRiskyConfirm && riskyConfirmOpen && (
                <div className="flex items-center justify-end gap-2 px-1 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setRiskyConfirmOpen(false)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                      isOwn
                        ? 'text-purple-100 hover:bg-white/15'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-amoled-elevated'
                    }`}
                  >
                    {t('chat.bubble.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmRiskyDownload}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-600 text-white hover:bg-amber-700 transition-colors"
                  >
                    {t('chat.bubble.downloadAnyway')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* URL non valido, solo per media legacy in chiaro. Per i media cifrati
              safeMediaUrl è null anche solo perché non ancora decifrato/consentito:
              in quel caso lo stato è già mostrato da consenso/spinner/errore sopra,
              e questo messaggio sarebbe fuorviante. */}
          {mediaUrl && !safeMediaUrl && !isEncryptedMedia && (
            <span className={`block text-xs italic mb-2 ${isOwn ? 'text-purple-100' : 'text-gray-500 dark:text-gray-400'}`}>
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
            {isPinned && (
              <span title={t('chat.pin.pinnedBadge')} aria-label={t('chat.pin.pinnedBadge')} className="leading-none opacity-80">
                <Icon name="pushPin" className="w-3 h-3" />
              </span>
            )}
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
                  className={`motion-pop-in inline-flex items-center rounded-full px-1.5 py-0.5 text-xs leading-none hover:scale-110 transition-transform duration-150 ${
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
        {!isOwn && !selectionMode && (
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
      </div>

      {/* Context menu. Portal su document.body: evita clipping e stacking context
          dei container padre (`overflow-hidden` / `overflow-y-auto`), così
          menu/modali/lightbox restano sempre posizionati rispetto al viewport
          anche con chat scrollata in fondo. Stessa ragione per DeliveryDetails
          e lightbox qui sotto. Non rimuovere il portal. */}
      {menuPos && createPortal(
        <div
          ref={menuRef}
          className="motion-popover-in fixed z-50 bg-white/95 dark:bg-amoled-elevated/95 backdrop-blur-md border border-obsidian-line/80 dark:border-amoled-border rounded-xl shadow-modal-light dark:shadow-modal-dark py-1 min-w-[180px]"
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
                  className="w-8 h-8 rounded-full text-lg flex items-center justify-center hover:bg-obsidian-tint dark:hover:bg-amoled-muted hover:scale-125 active:scale-95 transition-[transform,background-color] duration-150"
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
          {hasPin && (
            <button
              onClick={handleTogglePin}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <Icon name="pushPin" className="w-4 h-4 shrink-0" />
              <span>{t(isPinned ? 'chat.bubble.unpin' : 'chat.bubble.pin')}</span>
            </button>
          )}
          {hasSelect && (
            <button
              onClick={() => { setMenuPos(null); onStartSelect?.() }}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <Icon name="check" className="w-4 h-4 shrink-0" />
              <span>{t('chat.bubble.select')}</span>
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
          alt={mediaName || t('chat.media.image')}
          label={t('chat.bubble.lightbox')}
          downloadName={downloadName}
          onClose={() => setLightbox(false)}
        />,
        document.body
      )}
    </>
  )
}
