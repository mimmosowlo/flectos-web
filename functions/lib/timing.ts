/**
 * Confronto di due stringhe a tempo costante.
 *
 * FL-66 (audit 2026-09-21): il webhook del push confrontava il secret con
 * `token !== secret`. Il commento in codice diceva che con un secret ad alta
 * entropia il timing non rivela nulla di utile — e per quel caso è vero — ma il
 * confronto di `cron.ts` era già `timingSafeEqual`: due implementazioni della
 * stessa cosa, e la più debole sul percorso più esposto (l'endpoint pubblico).
 *
 * Sta in un modulo a parte per non importare tutto `cron.ts` (e i suoi
 * dipendenze) dentro `notify.ts`: il confronto è tre righe, il modulo pure.
 */
import { sha256 } from '@noble/hashes/sha2.js'

const enc = new TextEncoder()

export function timingSafeEqual(a: string, b: string): boolean {
  const ha = sha256(enc.encode(a))
  const hb = sha256(enc.encode(b))
  let diff = 0
  for (let i = 0; i < 32; i++) diff |= ha[i] ^ hb[i]
  return diff === 0
}
