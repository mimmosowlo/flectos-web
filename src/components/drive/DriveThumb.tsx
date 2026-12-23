import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/Icon'
import { downloadFileBlob } from '../../lib/drive/driveService'
import type { DriveEntry } from '../../lib/drive/manifest'

// Miniatura per la vista a griglia. Per le immagini "leggere" decifra il file e
// mostra l'anteprima solo quando entra vicino al viewport, con concorrenza
// limitata per non saturare la RAM di Safari iOS in cartelle grandi.
const THUMB_MAX = 5 * 1024 * 1024
export const MAX_CONCURRENT_THUMBS = 4

let activeThumbs = 0
const thumbQueue: Array<() => void> = []

function pumpThumbQueue() {
  while (activeThumbs < MAX_CONCURRENT_THUMBS && thumbQueue.length > 0) {
    const next = thumbQueue.shift()
    if (next) next()
  }
}

export function enqueueThumbLoad(run: () => Promise<void>): () => void {
  let cancelled = false
  let started = false
  const start = () => {
    if (cancelled) return
    started = true
    activeThumbs++
    void run().finally(() => {
      activeThumbs = Math.max(0, activeThumbs - 1)
      pumpThumbQueue()
    })
  }
  if (activeThumbs < MAX_CONCURRENT_THUMBS) {
    start()
  } else {
    thumbQueue.push(start)
  }
  return () => {
    cancelled = true
    if (!started) {
      const idx = thumbQueue.indexOf(start)
      if (idx !== -1) thumbQueue.splice(idx, 1)
    }
  }
}

function typeIcon(mime: string): 'image' | 'video' | 'music' | 'clip' {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'music'
  return 'clip'
}

export function DriveThumb({ entry }: { entry: DriveEntry }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const isImg = entry.mime.startsWith('image/') && entry.size <= THUMB_MAX

  useEffect(() => {
    if (!isImg || visible) return
    const el = hostRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [isImg, visible])

  useEffect(() => {
    if (!isImg || !visible) return
    let alive = true
    let u: string | null = null
    const cancelQueue = enqueueThumbLoad(async () => {
      try {
        const b = await downloadFileBlob(entry)
        if (alive) {
          u = URL.createObjectURL(b)
          setUrl(u)
        }
      } catch {
        // Fallback silenzioso sull'icona del tipo file.
      }
    })
    return () => {
      alive = false
      cancelQueue()
      if (u) URL.revokeObjectURL(u)
    }
  }, [entry, isImg, visible])

  return (
    <div ref={hostRef} className="w-full h-full flex items-center justify-center">
      {url ? (
        <img src={url} alt={entry.name} className="w-full h-full object-cover" />
      ) : (
        <Icon name={typeIcon(entry.mime)} className="w-8 h-8 text-gray-400" />
      )}
    </div>
  )
}
