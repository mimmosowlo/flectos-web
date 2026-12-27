import { useId } from 'react'
import { parseGeoUri, extractLabel, osmLink } from '../../lib/geo/geohash'
import { Icon } from '../ui/Icon'
import { useTranslation } from '../../i18n'

interface Props {
  content: string
  isOwn: boolean
}

/** Formatta un raggio d'incertezza in un'etichetta leggibile. */
function formatRadius(m?: number): string | null {
  if (!m) return null
  if (m >= 1000) return `~${Math.round(m / 1000)} km`
  return `~${Math.round(m)} m`
}

/**
 * Card per un messaggio di posizione (geo: URI nel content).
 *
 * PRIVACY: NON scarica tile da nessun server, disegna localmente in SVG un cerchio
 * d'incertezza attorno al pin. La mappa vera si apre solo al tap esplicito
 * ("Apri in mappe"), su OpenStreetMap. Così l'anteprima non fa da canale di leak
 * verso un tile-server, che vanificherebbe la cifratura E2E del DM.
 */
export function LocationCard({ content, isOwn }: Props) {
  const { t } = useTranslation()
  const patternId = useId()
  const geo = parseGeoUri(content)
  if (!geo) return null
  const label = extractLabel(content)
  const radius = formatRadius(geo.uncertainty)

  const bg = isOwn ? 'bg-purple-800/40' : 'bg-gray-100 dark:bg-amoled-muted'
  const grid = isOwn ? 'rgba(255,255,255,0.10)' : 'rgba(120,120,140,0.15)'
  const ring = isOwn ? 'rgba(216,180,254,0.9)' : 'rgba(147,51,234,0.8)'
  const fill = isOwn ? 'rgba(216,180,254,0.18)' : 'rgba(147,51,234,0.14)'

  return (
    <div className={`rounded-xl overflow-hidden mb-1 ${bg}`} style={{ minWidth: 'min(220px, 100%)', maxWidth: '260px' }}>
      {/* Anteprima disegnata localmente: griglia neutra + cerchio d'incertezza + pin.
          Nessuna tile scaricata. */}
      <svg viewBox="0 0 260 120" className="w-full block" role="img" aria-label={t('chat.location.previewAria')}>
        <defs>
          <pattern id={patternId} width="26" height="26" patternUnits="userSpaceOnUse">
            <path d="M 26 0 L 0 0 0 26" fill="none" stroke={grid} strokeWidth="1" />
          </pattern>
        </defs>
        <rect width="260" height="120" fill={`url(#${patternId})`} />
        <circle cx="130" cy="60" r="34" fill={fill} stroke={ring} strokeWidth="1.5" />
        {/* pin */}
        <g transform="translate(130,60)">
          <path
            d="M0,-16 C7,-16 12,-11 12,-4 C12,4 0,16 0,16 C0,16 -12,4 -12,-4 C-12,-11 -7,-16 0,-16 Z"
            fill={ring}
          />
          <circle cx="0" cy="-4" r="4" fill={isOwn ? '#3b0764' : '#ffffff'} />
        </g>
      </svg>

      <div className="px-3 py-2">
        <div className="flex items-center gap-1.5">
          <Icon name="pin" className="w-4 h-4 shrink-0" />
          <span className={`text-sm font-medium truncate ${isOwn ? 'text-purple-50' : 'text-gray-800 dark:text-gray-100'}`}>
            {label || t('chat.location.fallbackLabel')}
          </span>
        </div>
        <p className={`text-xs mt-0.5 ${isOwn ? 'text-purple-200/80' : 'text-gray-500 dark:text-gray-400'}`}>
          {geo.lat.toFixed(4)}, {geo.lon.toFixed(4)}
          {radius && <span> {t('chat.location.accuracy', { radius })}</span>}
        </p>
        <a
          href={osmLink(geo)}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-block mt-1.5 text-xs font-medium underline ${
            isOwn ? 'text-purple-100 hover:text-white' : 'text-purple-600 dark:text-purple-400 hover:text-purple-800'
          }`}
        >
          {t('chat.location.openInMaps')}
        </a>
      </div>
    </div>
  )
}
