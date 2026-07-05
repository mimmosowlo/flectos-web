import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import {
  truncate, buildGeoUri, PRECISION_LEN, PRECISION_LABEL, type Precision,
} from '../../lib/geo/geohash'

interface Props {
  onClose: () => void
  /** content = etichetta + geo: URI; geohash = per il tag ["g", ...] sul rumor. */
  onConfirm: (content: string, geohash: string) => void
}

type Status = 'locating' | 'located' | 'error'

const PRECISIONS: Precision[] = ['exact', 'approx', 'city']

function formatRadius(m: number): string {
  return m >= 1000 ? `~${Math.round(m / 1000)} km` : `~${Math.round(m)} m`
}

/**
 * Selettore posizione per il mittente. Prende la posizione GPS attuale, lascia
 * scegliere la precisione (default Approssimata) e un'etichetta opzionale, poi
 * TRONCA le coordinate alla cella geohash prima di costruire il messaggio: il dato
 * preciso non lascia mai il dispositivo quando la precisione non è "Esatta".
 */
export function LocationShareModal({ onClose, onConfirm }: Props) {
  const [status, setStatus] = useState<Status>('locating')
  const [raw, setRaw] = useState<{ lat: number; lon: number } | null>(null)
  const [precision, setPrecision] = useState<Precision>('approx')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setStatus('error')
      setError('Geolocalizzazione non disponibile su questo dispositivo.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setRaw({ lat: pos.coords.latitude, lon: pos.coords.longitude })
        setStatus('located')
      },
      (err) => {
        setStatus('error')
        setError(
          err.code === err.PERMISSION_DENIED
            ? 'Permesso posizione negato. Consentilo dalle impostazioni del browser.'
            : 'Impossibile ottenere la posizione. Riprova.'
        )
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    )
  }, [])

  const preview = raw ? truncate(raw.lat, raw.lon, precision) : null

  const handleSend = () => {
    if (!raw) return
    const p = truncate(raw.lat, raw.lon, precision)
    const geoUri = buildGeoUri(p)
    const trimmed = label.trim()
    const content = trimmed ? `${trimmed}\n${geoUri}` : geoUri
    onConfirm(content, p.geohash)
    onClose()
  }

  return (
    <Modal
      onClose={onClose}
      title="Condividi posizione"
      footer={
        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-gray-100 dark:bg-amoled-elevated text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-amoled-muted transition-colors"
          >
            Annulla
          </button>
          <button
            onClick={handleSend}
            disabled={status !== 'located'}
            className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-primary dark:bg-purple-800 text-white hover:bg-primary-light dark:hover:bg-purple-700 transition-colors disabled:opacity-40"
          >
            Invia posizione
          </button>
        </div>
      }
    >
      <div className="px-5 py-4 flex flex-col gap-4">
        {status === 'locating' && (
          <p className="text-sm text-gray-500 dark:text-gray-400 animate-pulse">Ottengo la posizione…</p>
        )}

        {status === 'error' && (
          <p className="text-sm text-red-500 dark:text-red-400">{error}</p>
        )}

        {status === 'located' && preview && (
          <>
            <div>
              <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-2">Precisione</p>
              <div className="flex gap-2">
                {PRECISIONS.map((p) => (
                  <button
                    key={p}
                    onClick={() => setPrecision(p)}
                    className={`flex-1 py-2 rounded-xl text-sm font-medium border transition-colors ${
                      precision === p
                        ? 'bg-primary/10 border-primary text-primary dark:bg-purple-900/40 dark:border-purple-500 dark:text-purple-200'
                        : 'border-gray-200 dark:border-amoled-border text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-amoled-elevated'
                    }`}
                  >
                    {PRECISION_LABEL[p]}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-2">
                Area condivisa: <span className="font-medium">{formatRadius(preview.uncertainty!)}</span>
                {precision !== 'exact' && ' — la posizione precisa non viene inviata.'}
              </p>
            </div>

            <div>
              <label htmlFor="loc-label" className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">
                Etichetta (opzionale)
              </label>
              <input
                id="loc-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value.slice(0, 80))}
                placeholder="Es. Casa, Bar Centrale…"
                className="w-full rounded-xl border border-gray-200 dark:border-amoled-border px-3 py-2 text-sm bg-white dark:bg-amoled-elevated text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            <p className="text-xs text-gray-400 dark:text-gray-500">
              geohash len {PRECISION_LEN[precision]} · {preview.lat.toFixed(4)}, {preview.lon.toFixed(4)}
            </p>
          </>
        )}
      </div>
    </Modal>
  )
}
