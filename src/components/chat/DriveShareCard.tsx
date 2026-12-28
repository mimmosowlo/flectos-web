import { Icon } from '../ui/Icon'
import { t as tFuoriReact, useTranslation } from '../../i18n'
import { getBackendOrigin } from '../../lib/desktop/bridge'

// Card per un file del Drive condiviso via DM. Rileva il link di share nel testo
// del messaggio (rendering "bello" lato Flectos); un client Nostr generico mostra
// invece il link cliccabile, stesso payload, massima interoperabilità.

const SHARE_RE = /(https?:\/\/\S+?\/#\/s\/[0-9a-f]{64}\?[^\s]+)/i

/**
 * Il link di share è del NOSTRO dominio, o non è un link di share.
 *
 * La regex vincola lo scheme e la forma del percorso ma lascia l'host libero,
 * e il messaggio arriva da un peer: chiunque poteva mandare
 * `https://esca.example/#/s/<64 hex>?…` e ottenere una card con scritto "File
 * condiviso · cifrato E2E" che porta dove vuole lui. La fiducia in quella card
 * è la nostra, e prestarla a un dominio altrui è phishing servito da noi.
 *
 * Fuori dal nostro origin il messaggio resta testo normale, il link si vede
 * ancora, ma senza i panni della nostra interfaccia.
 */
function stessoOrigin(url: string, ownOrigin: string): boolean {
  if (!ownOrigin) return false
  try {
    return new URL(url).origin === ownOrigin
  } catch {
    return false
  }
}

/**
 * Estrae URL di share e nome del file dal testo del messaggio, o null. PURA.
 *
 * [ownOrigin] è l'origin di cui ci fidiamo. Esplicito e non letto da `window`
 * qui dentro, perché è ciò che tiene la funzione testabile e verificabile: la
 * decisione di sicurezza dev'essere leggibile nella firma.
 */
export function parseShareMessage(
  content: string,
  ownOrigin: string = getBackendOrigin(),
): { url: string; name: string } | null {
  const m = SHARE_RE.exec(content)
  if (!m) return null
  if (!stessoOrigin(m[1], ownOrigin)) return null
  const nameLine = content.split('\n').map((l) => l.trim()).find((l) => l.startsWith('📎'))
  // `t()` e non l'hook: questa è una funzione pura, non un componente, e il
  // nome di ripiego è comunque testo che l'utente legge. Fuori da React `t()`
  // legge la lingua corrente dallo store, come per ogni messaggio di `lib/`.
  const ripiego = tFuoriReact('chat.share.fallbackName')
  const name = nameLine ? nameLine.replace(/^📎\s*/, '').trim() : ripiego
  return { url: m[1], name: name || ripiego }
}

export function DriveShareCard({ content, isOwn }: { content: string; isOwn?: boolean }) {
  const { t } = useTranslation()
  const parsed = parseShareMessage(content)
  if (!parsed) return null
  return (
    <a
      href={parsed.url}
      // L'URL è vincolato al nostro origin da parseShareMessage; `rel` resta
      // come cintura di sicurezza se un domani qualcuno allentasse quel
      // controllo.
      rel="noopener noreferrer"
      className={`flex items-center gap-3 p-2.5 rounded-xl transition-colors max-w-xs ${
        isOwn
          ? 'bg-white/15 hover:bg-white/20 text-white'
          : 'bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10'
      }`}
    >
      <span className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
        isOwn
          ? 'bg-white/20 text-white'
          : 'bg-primary/15 dark:bg-purple-500/20 text-primary dark:text-purple-300'
      }`}>
        <Icon name="clip" className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium truncate">{parsed.name}</p>
        <p className={`text-[11px] ${isOwn ? 'text-purple-100/85' : 'opacity-70'}`}>{t('chat.share.cardSubtitle')}</p>
      </div>
      <Icon name="download" className={`w-4 h-4 shrink-0 ${isOwn ? 'text-white/90' : 'opacity-60'}`} />
    </a>
  )
}
