// Decisioni del service worker, estratte in funzioni PURE.
//
// Perché un modulo a parte: `src/sw.ts` non è importabile in un test — registra
// listener su `self` e legge `__WB_MANIFEST` a tempo di import — quindi la logica
// che vale la pena difendere vive qui, dove si può testare senza un service worker
// vero. Stesso schema di `groupMembershipTrust.ts` e `atRestPolicy.ts`.

export const NOTIFICATION_ICON = '/icons/icon-192.png'
export const NOTIFICATION_BADGE = '/icons/badge-96.png'

/**
 * Testo del corpo della notifica push per una lingua, con fallback.
 *
 * FL-65 (audit 2026-09-21): la lettura era `messaggi[lingua] ?? messaggi[predefinita]`
 * e la lingua arriva da un `postMessage` della pagina. Con un valore come
 * `__proto__` o `constructor`, `messaggi[lingua]` restituisce una proprietà
 * EREDITATA — il prototipo, o una funzione — che è truthy: il `??` non scattava e
 * il corpo della notifica diventava `[object Object]` o il testo di una funzione.
 * Qui si legge solo una proprietà PROPRIA, che è l'unica cosa che quel valore
 * dovrebbe poter selezionare.
 */
export function testoNotificaPush(
  lingua: unknown,
  messaggi: Record<string, string>,
  predefinita: string,
): string {
  if (typeof lingua !== 'string') return messaggi[predefinita]
  // `hasOwnProperty.call` e non `Object.hasOwn`: la lib di questo progetto è
  // ES2021, e la forma classica fa la stessa cosa senza alzare il target.
  return Object.prototype.hasOwnProperty.call(messaggi, lingua)
    ? messaggi[lingua]
    : messaggi[predefinita]
}

/**
 * La lingua ha davvero un testo di notifica?
 *
 * Serve a NON salvare lingue che il worker non sa rendere: `testoNotificaPush`
 * ripiegherebbe comunque sull'inglese, quindi il risultato visibile è lo stesso,
 * e la differenza è che una lingua sconosciuta non entra nello storage del worker.
 */
export function linguaSupportata(valore: unknown, disponibili: Record<string, string>): boolean {
  return typeof valore === 'string' && Object.prototype.hasOwnProperty.call(disponibili, valore)
}

/**
 * Il comando arriva da una pagina della NOSTRA origine?
 *
 * FL-27 (audit 2026-09-21): i listener `message` del service worker agivano sul
 * payload senza guardare chi lo mandava. Un service worker può ricevere comandi da
 * qualunque client della sua origine: non è un confine forte, ma il worker comanda
 * cose che alla pagina non competono (skipWaiting, lingua delle notifiche,
 * conversazione da aprire), e il controllo costa una riga. `source.url` è la
 * pagina mittente secondo il browser: se manca, non si agisce.
 */
export function mittenteDellaStessaOrigine(
  sourceUrl: string | null | undefined,
  origine: string,
): boolean {
  if (!sourceUrl || !origine) return false
  try {
    return new URL(sourceUrl).origin === new URL(origine).origin
  } catch {
    // URL non parsabile: non è una pagina nostra.
    return false
  }
}
