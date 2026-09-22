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
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
