import { Icon } from '../ui/Icon'

// Card per un file del Drive condiviso via DM. Rileva il link di share nel testo
// del messaggio (rendering "bello" lato Flectos); un client Nostr generico mostra
// invece il link cliccabile — stesso payload, massima interoperabilità.

const SHARE_RE = /(https?:\/\/\S+?\/#\/s\/[0-9a-f]{64}\?[^\s]+)/i

/** Estrae URL di share e nome del file dal testo del messaggio, o null. PURA. */
export function parseShareMessage(content: string): { url: string; name: string } | null {
  const m = SHARE_RE.exec(content)
  if (!m) return null
  const nameLine = content.split('\n').map((l) => l.trim()).find((l) => l.startsWith('📎'))
  const name = nameLine ? nameLine.replace(/^📎\s*/, '').trim() : 'File condiviso'
  return { url: m[1], name: name || 'File condiviso' }
}

export function DriveShareCard({ content }: { content: string; isOwn?: boolean }) {
  const parsed = parseShareMessage(content)
  if (!parsed) return null
  return (
    <a
      href={parsed.url}
      className="flex items-center gap-3 p-2.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 transition-colors max-w-xs"
    >
      <span className="w-10 h-10 rounded-lg bg-primary/15 dark:bg-purple-500/20 text-primary dark:text-purple-300 flex items-center justify-center shrink-0">
        <Icon name="clip" className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium truncate">{parsed.name}</p>
        <p className="text-[11px] opacity-70">File condiviso · cifrato E2E</p>
      </div>
      <Icon name="download" className="w-4 h-4 opacity-60 shrink-0" />
    </a>
  )
}
