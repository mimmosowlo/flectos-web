import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/Icon'
import { useDialogFocus } from '../ui/useDialogFocus'
import { useTranslation } from '../../i18n'
import { prefersReducedMotion, resolveExitDelay } from '../../hooks/usePresence'

export interface ImageLightboxProps {
  src: string
  alt: string
  label: string
  downloadName: string
  onClose: () => void
  footer?: React.ReactNode
  zIndexClass?: string
}

/**
 * Ingrandimento immagine con zoom (1×/2×/3×), trascinamento, download e chiusura
 * con clic sullo sfondo o Esc. Il focus entra all'apertura e torna dov'era alla
 * chiusura (useDialogFocus).
 */
export function ImageLightbox({
  src,
  alt,
  label,
  downloadName,
  onClose,
  footer,
  zIndexClass = 'z-[60]',
}: ImageLightboxProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<1 | 2 | 3>(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const closeTimerRef = useRef<number | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null)

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(closeTimerRef.current)
      }
    }
  }, [])

  const requestClose = useCallback(() => {
    if (closingRef.current) return
    const delay = resolveExitDelay(150, prefersReducedMotion())
    if (delay === 0 || typeof window === 'undefined') {
      closingRef.current = true
      onCloseRef.current()
      return
    }
    closingRef.current = true
    setClosing(true)
    closeTimerRef.current = window.setTimeout(() => onCloseRef.current(), delay)
  }, [])

  useDialogFocus(ref, requestClose)

  const zoomIn = () => setZoom((z) => (z === 1 ? 2 : 3))
  const zoomOut = () => {
    setZoom((z) => {
      const next = z === 3 ? 2 : 1
      if (next === 1) setPan({ x: 0, y: 0 })
      return next
    })
  }
  const resetZoom = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=') {
        e.preventDefault()
        zoomIn()
      } else if (e.key === '-') {
        e.preventDefault()
        zoomOut()
      } else if (e.key === '0') {
        e.preventDefault()
        resetZoom()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y, moved: false }
    if (zoom > 1) e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.hypot(dx, dy) > 4) d.moved = true
    if (zoom > 1) setPan({ x: d.origX + dx, y: d.origY + dy })
  }

  const handlePointerUp = () => {
    if (dragRef.current && zoom === 1) dragRef.current = null
  }

  const handleImageClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.stopPropagation()
    if (dragRef.current?.moved) {
      dragRef.current = null
      return
    }
    dragRef.current = null
    if (zoom === 1) setZoom(2)
    else resetZoom()
  }

  return (
    <div
      ref={ref}
      onClick={requestClose}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabIndex={-1}
      className={`fixed inset-0 desktop-below-titlebar ${zIndexClass} bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 overflow-hidden focus:outline-none ${
        closing ? 'motion-backdrop-out pointer-events-none' : 'motion-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute right-4 z-10 flex items-center gap-1 rounded-full bg-black/65 backdrop-blur-sm border border-white/15 px-1.5 py-1 text-white"
        style={{ top: 'calc(1rem + env(safe-area-inset-top, 0px))' }}
      >
        <button
          type="button"
          onClick={zoomOut}
          disabled={zoom <= 1}
          aria-label={t('chat.lightbox.zoomOut')}
          title={t('chat.lightbox.zoomOut')}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/15 disabled:opacity-40 press-scale transition-colors"
        >
          <Icon name="minus" className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={resetZoom}
          aria-label={t('chat.lightbox.resetZoom')}
          title={t('chat.lightbox.resetZoom')}
          className="min-w-[44px] h-8 px-2 rounded-full text-xs font-medium tabular-nums hover:bg-white/15 press-scale transition-colors"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={zoomIn}
          disabled={zoom >= 3}
          aria-label={t('chat.lightbox.zoomIn')}
          title={t('chat.lightbox.zoomIn')}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/15 disabled:opacity-40 press-scale transition-colors"
        >
          <Icon name="plus" className="w-4 h-4" />
        </button>
        <a
          href={src}
          download={downloadName}
          rel="noopener noreferrer"
          aria-label={t('chat.bubble.downloadFile')}
          title={t('chat.bubble.downloadFile')}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/15 press-scale transition-colors"
        >
          <Icon name="download" className="w-4 h-4" />
        </a>
        <button
          type="button"
          onClick={requestClose}
          aria-label={t('chat.lightbox.close')}
          title={t('chat.lightbox.close')}
          className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/15 press-scale transition-colors"
        >
          <Icon name="close" className="w-4 h-4" />
        </button>
      </div>
      <div className={`max-w-full max-h-full flex items-center justify-center ${closing ? 'motion-modal-out' : 'motion-modal-in'}`}>
        <img
          src={src}
          alt={alt}
          draggable={false}
          referrerPolicy="no-referrer"
          onClick={handleImageClick}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          className={`max-w-full max-h-full object-contain rounded-lg select-none transition-transform duration-150 ${
            zoom > 1 ? 'cursor-grab active:cursor-grabbing touch-none' : 'cursor-zoom-in'
          }`}
        />
      </div>
      {footer && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-5 left-1/2 -translate-x-1/2 z-10"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          {footer}
        </div>
      )}
    </div>
  )
}
