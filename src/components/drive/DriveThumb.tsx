import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { downloadFileBlob } from '../../lib/drive/driveService'
import type { DriveEntry } from '../../lib/drive/manifest'

// Miniatura per la vista a griglia. Per le immagini "leggere" decifra il file e
// mostra l'anteprima; per gli altri tipi (o immagini grandi) mostra un'icona.
// Cap per non decifrare immagini enormi solo per una thumbnail.
const THUMB_MAX = 5 * 1024 * 1024

function typeIcon(mime: string): 'image' | 'video' | 'music' | 'clip' {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'music'
  return 'clip'
}

export function DriveThumb({ entry }: { entry: DriveEntry }) {
  const [url, setUrl] = useState<string | null>(null)
  const isImg = entry.mime.startsWith('image/') && entry.size <= THUMB_MAX

  useEffect(() => {
    if (!isImg) return
    let alive = true
    let u: string | null = null
    downloadFileBlob(entry)
      .then((b) => { if (alive) { u = URL.createObjectURL(b); setUrl(u) } })
      .catch(() => {})
    return () => { alive = false; if (u) URL.revokeObjectURL(u) }
  }, [entry, isImg])

  if (url) return <img src={url} alt={entry.name} className="w-full h-full object-cover" />
  return <Icon name={typeIcon(entry.mime)} className="w-8 h-8 text-gray-400" />
}
