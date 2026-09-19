// Geohash + geo: URI (RFC 5870), utility self-contained per la condivisione
// posizione. Niente dipendenze esterne: l'algoritmo geohash è breve e standard.
//
// Privacy by-design: la condivisione approssimata/città NON invia le coordinate
// precise con un semplice "hint", le TRONCA davvero. `truncate()` fa encode alla
// lunghezza scelta e poi decode al centro cella, così il dato preciso non entra mai
// nel messaggio. Il destinatario (anche malevolo) non può recuperare più della cella.

import { t, type TranslationKey } from '../../i18n'

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

// Lunghezza geohash per livello di precisione:
//   9 ≈ ±2.4 m, 6 ≈ ±0.6 km, 4 ≈ ±20 km (metà lato cella).
export type Precision = 'exact' | 'approx' | 'city'
export const PRECISION_LEN: Record<Precision, number> = { exact: 9, approx: 6, city: 4 }
/**
 * Le etichette leggibili, come CHIAVI di dizionario.
 *
 * Erano un `Record<Precision, string>` con dentro le frasi italiane. Una frase
 * dentro una costante di modulo si legge una volta sola, all'import: dopo un
 * cambio di lingua continuerebbe a mostrare quella precedente. Qui restano le
 * chiavi, e il testo si compone alla chiamata.
 */
const PRECISION_KEY: Record<Precision, TranslationKey> = {
  exact: 'location.precision.exact',
  approx: 'location.precision.approx',
  city: 'location.precision.city',
}

/** Etichetta di un livello di precisione, nella lingua corrente. */
export function etichettaPrecisione(p: Precision): string {
  return t(PRECISION_KEY[p])
}

export interface GeoPoint {
  lat: number
  lon: number
  /** Raggio d'incertezza in metri (dalla cella geohash). */
  uncertainty?: number
}

/** Codifica lat/lon in un geohash di lunghezza `precision`. */
export function encode(lat: number, lon: number, precision: number): string {
  let idx = 0
  let bit = 0
  let evenBit = true
  let geohash = ''
  let latMin = -90, latMax = 90
  let lonMin = -180, lonMax = 180

  while (geohash.length < precision) {
    if (evenBit) {
      const lonMid = (lonMin + lonMax) / 2
      if (lon >= lonMid) { idx = idx * 2 + 1; lonMin = lonMid } else { idx = idx * 2; lonMax = lonMid }
    } else {
      const latMid = (latMin + latMax) / 2
      if (lat >= latMid) { idx = idx * 2 + 1; latMin = latMid } else { idx = idx * 2; latMax = latMid }
    }
    evenBit = !evenBit
    if (++bit === 5) {
      geohash += BASE32[idx]
      bit = 0
      idx = 0
    }
  }
  return geohash
}

interface Bounds { latMin: number; latMax: number; lonMin: number; lonMax: number }

function decodeBounds(geohash: string): Bounds {
  let evenBit = true
  let latMin = -90, latMax = 90
  let lonMin = -180, lonMax = 180
  for (const ch of geohash.toLowerCase()) {
    const cd = BASE32.indexOf(ch)
    if (cd === -1) continue
    for (let n = 4; n >= 0; n--) {
      const bitN = (cd >> n) & 1
      if (evenBit) {
        const lonMid = (lonMin + lonMax) / 2
        if (bitN === 1) lonMin = lonMid; else lonMax = lonMid
      } else {
        const latMid = (latMin + latMax) / 2
        if (bitN === 1) latMin = latMid; else latMax = latMid
      }
      evenBit = !evenBit
    }
  }
  return { latMin, latMax, lonMin, lonMax }
}

/** Decodifica un geohash nel centro cella + errore (metà lato) in gradi. */
export function decode(geohash: string): { lat: number; lon: number; latErr: number; lonErr: number } {
  const b = decodeBounds(geohash)
  return {
    lat: (b.latMin + b.latMax) / 2,
    lon: (b.lonMin + b.lonMax) / 2,
    latErr: (b.latMax - b.latMin) / 2,
    lonErr: (b.lonMax - b.lonMin) / 2,
  }
}

/** Raggio d'incertezza approssimato di un geohash, in metri. */
export function cellRadiusMeters(geohash: string): number {
  const d = decode(geohash)
  const mPerDegLat = 111_320
  const latM = d.latErr * mPerDegLat
  const lonM = d.lonErr * mPerDegLat * Math.cos((d.lat * Math.PI) / 180)
  return Math.round(Math.hypot(latM, lonM))
}

/**
 * Tronca lat/lon alla precisione scelta: encode → decode → centro cella.
 * Restituisce il punto snappato + geohash + raggio d'incertezza. È QUI che si
 * ottiene la privacy reale: il preciso viene scartato prima di costruire il messaggio.
 */
export function truncate(lat: number, lon: number, precision: Precision): GeoPoint & { geohash: string } {
  const geohash = encode(lat, lon, PRECISION_LEN[precision])
  const d = decode(geohash)
  return { lat: d.lat, lon: d.lon, geohash, uncertainty: cellRadiusMeters(geohash) }
}

/** Costruisce un geo: URI RFC 5870: geo:lat,lon[;u=uncertainty]. */
export function buildGeoUri(p: GeoPoint): string {
  const base = `geo:${p.lat.toFixed(6)},${p.lon.toFixed(6)}`
  return p.uncertainty ? `${base};u=${Math.round(p.uncertainty)}` : base
}

const GEO_URI_RE = /geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,-?\d+(?:\.\d+)?)?(?:;u=(\d+(?:\.\d+)?))?/i

/** Estrae un geo: URI da un testo (content del messaggio). Null se assente/invalido. */
export function parseGeoUri(text: string): (GeoPoint & { raw: string }) | null {
  const m = text.match(GEO_URI_RE)
  if (!m) return null
  const lat = parseFloat(m[1])
  const lon = parseFloat(m[2])
  if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  const uncertainty = m[3] ? parseFloat(m[3]) : undefined
  return { lat, lon, uncertainty, raw: m[0] }
}

/** Testo del messaggio esclusa la geo: URI (l'etichetta scritta dall'utente), o null. */
export function extractLabel(content: string): string | null {
  const geo = parseGeoUri(content)
  if (!geo) return null
  const label = content.replace(geo.raw, '').replace(/^📍\s*/, '').trim()
  return label || null
}

/** Link "apri in mappe" per il web: OpenStreetMap (privacy-friendlier di Google). */
export function osmLink(p: GeoPoint): string {
  const zoom = p.uncertainty && p.uncertainty > 5000 ? 11 : p.uncertainty && p.uncertainty > 500 ? 14 : 16
  return `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=${zoom}/${p.lat}/${p.lon}`
}
