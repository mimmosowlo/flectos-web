import { format } from 'date-fns'
import { it } from 'date-fns/locale'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { DecryptedMessage } from '../../types/nostr'

interface Props {
  message: DecryptedMessage
}

// Estrae il nome file dall'URL (fallback generico)
function fileNameFromUrl(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/')
    const name = parts[parts.length - 1]
    return name || 'file'
  } catch {
    return 'file'
  }
}

export function MessageBubble({ message }: Props) {
  const { content, createdAt, isOwn, mediaUrl, mediaType } = message
  const time = format(createdAt * 1000, 'HH:mm', { locale: it })

  return (
    <div className={`flex ${isOwn ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[75%] rounded-2xl px-4 py-2 shadow-sm ${
          isOwn
            ? 'bg-primary text-white rounded-br-sm'
            : 'bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 rounded-bl-sm border border-gray-100 dark:border-amoled-border'
        }`}
      >
        {/* Immagine — cliccabile per aprire in nuova tab */}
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

        {/* File generico — link scaricabile */}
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
                strong: ({ children }) => (
                  <strong className="font-semibold">{children}</strong>
                ),
                em: ({ children }) => (
                  <em className="italic">{children}</em>
                ),
                del: ({ children }) => (
                  <del className="line-through opacity-70">{children}</del>
                ),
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
  )
}
