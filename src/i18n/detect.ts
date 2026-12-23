// Rilevamento della lingua alla prima visita (GLOSSARIO-i18n.md §6).
//
// Sta in un file a parte e senza dipendenze da React o dallo store: è logica
// pura su una lista di stringhe, quindi si può testare senza montare niente.
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from './locales'

/**
 * Sceglie la lingua da usare, data la lista di preferenze del browser
 * (`navigator.languages`, in ordine di preferenza).
 *
 * Si scorre la lista e si prende la PRIMA lingua supportata, non solo la
 * prima in assoluto: un browser configurato `['de-DE', 'it-IT', 'en-US']`
 * deve vedere italiano, non inglese. Guardare solo `languages[0]` è l'errore
 * che manda in inglese tutti quelli che hanno una lingua madre che non
 * serviamo.
 *
 * Il confronto è sul codice base: `it-IT`, `it-CH` e `it` sono tutti `it`.
 * Le varianti regionali non si distinguono finché non servono formati diversi
 * (oggi l'italiano è uno solo; l'inglese è `en-US` per scelta, vedi §6).
 *
 * Se nessuna lingua è supportata si torna `DEFAULT_LOCALE`: l'inglese.
 */
export function detectLocale(preferenze: readonly string[]): Locale {
  for (const tag of preferenze) {
    const base = tag.toLowerCase().split('-')[0]
    const supportata = SUPPORTED_LOCALES.find((l) => l === base)
    if (supportata) return supportata
  }
  return DEFAULT_LOCALE
}

/**
 * Le preferenze linguistiche del browser, normalizzate in un array.
 *
 * `navigator.languages` è la lista completa e non è disponibile ovunque;
 * `navigator.language` è il ripiego. In un ambiente senza `navigator` (test in
 * Node, rendering lato server) si torna una lista vuota, che fa scattare il
 * default: nessun crash, nessun ramo speciale nel chiamante.
 */
export function browserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return []
  if (navigator.languages && navigator.languages.length > 0) return navigator.languages
  return navigator.language ? [navigator.language] : []
}
