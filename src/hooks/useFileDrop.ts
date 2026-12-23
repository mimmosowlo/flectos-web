import { useEffect, useRef, useState, type DragEvent } from 'react'

/** Riconosce un drag che contiene veri file (ignora selezioni di testo o link). */
export function hasDraggedFiles(dt: Pick<DataTransfer, 'types'> | null | undefined): boolean {
  return Boolean(dt?.types && Array.from(dt.types).includes('Files'))
}

/**
 * Gestisce il drag-and-drop di file su un contenitore con contatore di profondità
 * per evitare lo sfarfallio di `dragleave` attraversando gli elementi figli.
 */
export function useFileDrop(options: {
  disabled?: boolean
  onDropFiles: (files: File[]) => void
}) {
  const { disabled = false, onDropFiles } = options
  const [isDragging, setIsDragging] = useState(false)
  const depthRef = useRef(0)

  useEffect(() => {
    if (disabled) {
      depthRef.current = 0
      setIsDragging(false)
    }
  }, [disabled])

  const onDragEnter = (e: DragEvent) => {
    if (disabled || !hasDraggedFiles(e.dataTransfer)) return
    e.preventDefault()
    depthRef.current += 1
    setIsDragging(true)
  }

  const onDragOver = (e: DragEvent) => {
    if (disabled || !hasDraggedFiles(e.dataTransfer)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }

  const onDragLeave = (e: DragEvent) => {
    if (disabled || !hasDraggedFiles(e.dataTransfer)) return
    e.preventDefault()
    depthRef.current = Math.max(0, depthRef.current - 1)
    if (depthRef.current === 0) setIsDragging(false)
  }

  const onDrop = (e: DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return
    e.preventDefault()
    depthRef.current = 0
    setIsDragging(false)
    if (disabled) return
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (files.length > 0) onDropFiles(files)
  }

  return {
    isDragging,
    dropHandlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
  }
}
