// Allowlist MIME lato SERVER per i blob Blossom.
//
// Perché serve anche qui, se il client ha già `safeBlobMime` (src/lib/media/
// mediaCrypto.ts): quello sanifica il Blob costruito in memoria, cioè il SINK.
// Non dice nulla su cosa risponde il server a chi apre `/blossom/<hash>` come
// documento top-level. E `/blossom` è STESSO ORIGIN dell'app (settingsStore.ts),
// quindi un blob servito con `Content-Type: text/html` esegue script con
// l'origine di Flectos: localStorage, IndexedDB e cryptoWorker dell'utente.
// `script-src 'self'` non aiuta — il blob *è* 'self'.
//
// Difesa alla sorgente: il Content-Type dichiarato dall'uploader (input non
// fidato: chiunque abbia una chiave Nostr può caricare) viene ridotto al più
// vicino tipo NON attivo. Tutto il resto diventa application/octet-stream.
//
// L'allowlist è volutamente IDENTICA a quella del client: se le due divergono,
// un tipo passa da una parte e non dall'altra e il modello di minaccia si rompe
// in silenzio. Vedi __tests__/mime.test.ts, che fissa la parità.

const RASTER_IMAGE = new Set(['png', 'jpeg', 'webp', 'gif', 'avif', 'bmp'])
const SAFE_AUDIO = new Set(['mpeg', 'mp4', 'ogg', 'webm', 'wav', 'x-wav', 'aac', 'flac', '3gpp', 'x-m4a'])
const SAFE_VIDEO = new Set(['mp4', 'webm', 'ogg', 'quicktime', '3gpp', 'x-matroska'])

export const OCTET = 'application/octet-stream'

/**
 * Riduce un MIME dichiarato al più vicino tipo non-attivo consentito.
 * Puro. Nota: image/svg+xml NON è in RASTER_IMAGE → octet-stream (l'SVG è un
 * documento che esegue script, non un raster).
 */
export function safeBlobMime(declared: string | null | undefined): string {
  const norm = (declared || '').toLowerCase().split(';')[0].trim()
  const slash = norm.indexOf('/')
  if (slash < 0) return OCTET
  const type = norm.slice(0, slash)
  const sub = norm.slice(slash + 1)
  if (type === 'image') return RASTER_IMAGE.has(sub) ? `image/${sub}` : OCTET
  if (type === 'audio') return SAFE_AUDIO.has(sub) ? `audio/${sub}` : OCTET
  if (type === 'video') return SAFE_VIDEO.has(sub) ? `video/${sub}` : OCTET
  if (norm === 'application/pdf' || norm === 'text/plain') return norm
  return OCTET
}

/**
 * Applica a una risposta di retrieval le due difese contro l'XSS same-origin:
 *
 * 1. `Content-Type` sempre riscritto dall'allowlist — mai il valore grezzo che
 *    R2 ha memorizzato al momento dell'upload (i blob già in R2 con un tipo
 *    ostile vengono bonificati alla lettura, senza migrazione).
 * 2. `Content-Disposition: attachment` — il browser scarica invece di
 *    renderizzare. Vale SOLO per la navigazione top-level: `fetch()`, `<img>`,
 *    `<video>` e `<audio>` ignorano l'header, quindi il rendering in-app (che
 *    passa comunque da blob: decifrati) non cambia di una virgola.
 *
 * Il filename è l'hash: il nome originale non è mai stato caricato (viene
 * strippato prima dell'upload) e comunque non sarebbe fidato.
 */
export function hardenBlobHeaders(headers: Headers, hash: string): void {
  headers.set('Content-Type', safeBlobMime(headers.get('Content-Type')))
  headers.set('Content-Disposition', `attachment; filename="${hash}.bin"`)
}
