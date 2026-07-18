// Helper HTTP condivisi degli endpoint Blossom: CORS (i client Nostr chiamano
// cross-origin), validazione SHA-256 e parsing delle Range request (BUD-01).
// Spec: design interno Fase 1 (Blossom server) §4, §6.

export const HEX64 = /^[0-9a-f]{64}$/i

// Cap tecnico per SINGOLO blob (oltre alla quota per pubkey): protegge R2/Functions
// da upload abnormi. NOTA PIATTAFORMA: Cloudflare limita il body delle Pages
// Functions (~100 MB su Free/Pro/Business, 500 MB Enterprise); il tetto effettivo
// è min(questo cap, limite del piano). Lo streaming su R2 evita il limite di
// memoria del Worker (128 MB), non quello del body edge.
export const MAX_BLOB_BYTES = 500 * 1024 * 1024 // 500 MiB

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-SHA-256, X-Content-Length, X-Content-Type',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Content-Type, ETag, Accept-Ranges, X-Reason',
  'Access-Control-Max-Age': '86400',
}

/** Costruisce Headers con i CORS Blossom applicati sopra quelli passati. */
export function withCors(init?: HeadersInit): Headers {
  const h = new Headers(init)
  for (const [k, v] of Object.entries(CORS)) h.set(k, v)
  return h
}

/** Response con CORS applicati. */
export function corsResponse(body: BodyInit | null, init?: ResponseInit): Response {
  return new Response(body, { ...init, headers: withCors(init?.headers) })
}

/** Risposta di preflight CORS (OPTIONS). */
export function preflight(): Response {
  return corsResponse(null, { status: 204 })
}

export type RangeResult =
  | { offset: number; length: number } // range valido
  | 'unsatisfiable' // range fuori dai limiti -> 416
  | null // nessun range (o malformato: si serve l'intero, 200)

/**
 * Parsa un header `Range: bytes=...` per un blob di `size` byte. PURO.
 * Supporta `bytes=start-end`, `bytes=start-` (aperto) e `bytes=-suffix` (coda).
 * Malformato o assente -> null (il chiamante serve l'intero, 200).
 */
export function parseRange(header: string | null | undefined, size: number): RangeResult {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  const [, startS, endS] = m
  if (startS === '' && endS === '') return null

  // Coda: `bytes=-N` = ultimi N byte.
  if (startS === '') {
    const n = Number(endS)
    if (n <= 0) return 'unsatisfiable'
    const length = Math.min(n, size)
    return { offset: size - length, length }
  }

  const start = Number(startS)
  if (start >= size) return 'unsatisfiable'
  const end = endS === '' ? size - 1 : Math.min(Number(endS), size - 1)
  if (end < start) return 'unsatisfiable'
  return { offset: start, length: end - start + 1 }
}
