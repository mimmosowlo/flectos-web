import { useEffect, useRef, useState } from 'react'
import { format } from 'date-fns'
import { it } from 'date-fns/locale'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { DecryptedMessage } from '../../types/nostr'

interface Props {
  message: DecryptedMessage
  onForward?: (content: string) => void
  onDelete?: (id: string) => void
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

export function MessageBubble({ message, onForward, onDelete }: Props) {
  const { content, createdAt, isOwn, mediaUrl, mediaType, id } = message
  const time = format(createdAt * 1000, 'HH:mm', { locale: it })

  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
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

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0]
    longPressTimer.current = setTimeout(() => {
      longPressTimer.current = null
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
    navigator.clipboard.writeText(content)
    setMenuPos(null)
  }

  const handleForward = () => {
    onForward?.(content)
    setMenuPos(null)
  }

  const handleDelete = () => {
    setMenuPos(null)
    onDelete?.(id)
  }

  const hasForward = Boolean(onForward && content)
  const hasDelete = Boolean(onDelete)
  const menuItemCount = (content ? 1 : 0) + (hasForward ? 1 : 0) + (hasDelete ? 1 : 0)
  const menuHeight = menuItemCount * 44 + 16

  return (
    <>
      <div
        className={`flex ${isOwn ? 'justify-end' : 'justify-start'}`}
        onContextMenu={handleContextMenu}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchMove={handleTouchEnd}
      >
        <div
          className={`max-w-[75%] rounded-2xl px-4 py-2 shadow-sm select-none ${
            isOwn
              ? 'bg-primary text-white rounded-br-sm'
              : 'bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 rounded-bl-sm border border-gray-100 dark:border-amoled-border'
          }`}
        >
          {/* Immagine */}
          {mediaUrl && mediaType === 'image' && (
            <a href={mediaUrl} target="_blank" rel="noopener noreferrer">
              <img
                src={mediaUrl}
                alt="immagine"
                className="rounded-lg mb-2 max-w-full cursor-pointer hover:opacity-90 transition-opacity"
              />
            </a>
          )}

          {/* Audio */}
          {mediaUrl && mediaType === 'audio' && (
            <audio controls src={mediaUrl} className="mb-2 w-full" style={{ minWidth: '200px' }} />
          )}

          {/* Video */}
          {mediaUrl && mediaType === 'video' && (
            <video
              controls
              src={mediaUrl}
              className="rounded-lg mb-2 max-w-full"
              style={{ maxHeight: '300px' }}
            />
          )}

          {/* File generico */}
          {mediaUrl && mediaType === 'file' && (
            <a
              href={mediaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex items-center gap-2 mb-2 px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                isOwn
                  ? 'bg-purple-700/40 text-purple-100 hover:bg-purple-700/60'
                  : 'bg-gray-100 dark:bg-amoled-muted text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-elevated'
              }`}
            >
              <span className="text-lg shrink-0">📎</span>
              <span className="truncate">{fileNameFromUrl(mediaUrl)}</span>
              <span className="shrink-0 text-xs opacity-70">↓</span>
            </a>
          )}

          {/* Testo con Markdown */}
          {content && (
            <div className={`text-sm leading-relaxed break-words bubble-md ${isOwn ? 'bubble-md-sent' : 'bubble-md-received'}`}>
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ href, children }) => (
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
                          isOwn
                            ? 'bg-purple-700/50 text-purple-100'
                            : 'bg-gray-100 dark:bg-amoled-muted text-gray-800 dark:text-gray-200'
                        }`}
                        {...props}
                      >
                        {children}
                      </code>
                    ) : (
                      <code
                        className={`block px-3 py-2 rounded-lg text-xs font-mono my-1 overflow-x-auto ${
                          isOwn
                            ? 'bg-purple-700/50 text-purple-100'
                            : 'bg-gray-100 dark:bg-amoled-muted text-gray-800 dark:text-gray-200'
                        }`}
                        {...props}
                      >
                        {children}
                      </code>
                    ),
                  p: ({ children }) => (
                    <p className="mb-1 last:mb-0 whitespace-pre-wrap">{children}</p>
                  ),
                  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                  em: ({ children }) => <em className="italic">{children}</em>,
                  del: ({ children }) => <del className="line-through opacity-70">{children}</del>,
                  h1: ({ children }) => <p className="font-bold text-base mb-1">{children}</p>,
                  h2: ({ children }) => <p className="font-bold text-sm mb-1">{children}</p>,
                  h3: ({ children }) => <p className="font-semibold text-sm mb-0.5">{children}</p>,
                  ul: ({ children }) => <ul className="list-disc list-inside my-1 space-y-0.5">{children}</ul>,
                  ol: ({ children }) => <ol className="list-decimal list-inside my-1 space-y-0.5">{children}</ol>,
                  li: ({ children }) => <li className="text-sm">{children}</li>,
                  blockquote: ({ children }) => (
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
                }}
              >
                {content}
              </ReactMarkdown>
            </div>
          )}

          {/* Orario */}
          <p className={`text-xs mt-1 text-right ${
            isOwn ? 'text-purple-200' : 'text-gray-400 dark:text-gray-600'
          }`}>
            {time}
          </p>
        </div>
      </div>

      {/* Context menu */}
      {menuPos && (
        <div
          ref={menuRef}
          className="fixed z-50 bg-white dark:bg-amoled-elevated border border-gray-200 dark:border-amoled-border rounded-xl shadow-xl py-1 min-w-[180px]"
          style={{
            left: Math.min(menuPos.x, window.innerWidth - 196),
            top: Math.min(menuPos.y, window.innerHeight - menuHeight),
          }}
        >
          {content && (
            <button
              onClick={handleCopy}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <span>📋</span>
              <span>Copia testo</span>
            </button>
          )}
          {hasForward && (
            <button
              onClick={handleForward}
              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-amoled-muted transition-colors text-left"
            >
              <span>↪️</span>
              <span>Inoltra</span>
            </button>
          )}
          {hasDelete && (
            <>
              <div className="my-1 border-t border-gray-100 dark:border-amoled-border" />
              {confirmDelete ? (
                <div className="px-4 py-3 space-y-2">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Eliminare dal dispositivo?</p>
                  <div className="flex gap-2">
                    <button
                      onClick={handleDelete}
                      className="flex-1 py-1.5 text-xs rounded-lg bg-red-500 text-white hover:bg-red-600 active:bg-red-700 transition-colors font-medium"
                    >
                      Elimina
                    </button>
                    <button
                      onClick={() => setConfirmDelete(false)}
                      className="flex-1 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-amoled-muted text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-border transition-colors"
                    >
                      Annulla
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmDelete(true)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors text-left"
                >
                  <span>🗑️</span>
                  <span>Elimina</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </>
  )
}
