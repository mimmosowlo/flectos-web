// Tipi condivisi del livello i18n.
//
// Stanno in un file a parte e senza import, così `en.ts` e `it.ts` possono
// usarli senza creare un ciclo: le chiavi nascono dal dizionario inglese
// (`TranslationKey` in en.ts), i tipi dei valori nascono da qui.

/**
 * Forme plurali di una stringa, indicizzate per categoria CLDR.
 *
 * `other` è l'unica obbligatoria: è l'unica che ogni lingua del mondo possiede.
 * Le altre esistono solo dove servono — l'inglese usa `one`/`other`, l'italiano
 * `one`/`other`, ma il polacco ne ha quattro e l'arabo sei. Si dichiarano qui
 * solo quando una lingua le richiede davvero, invece di scrivere in anticipo
 * forme che nessuno userà.
 *
 * Dentro le forme, il numero si scrive `{count}`, come ogni altro segnaposto:
 * una sola sintassi in tutto il livello i18n.
 */
export interface PluralForms {
  zero?: string
  one?: string
  two?: string
  few?: string
  many?: string
  other: string
}

/** Una voce di dizionario: o una frase fissa, o un insieme di forme plurali. */
export type TranslationValue = string | PluralForms

/**
 * Valori da sostituire nei segnaposto `{nome}`.
 *
 * `count` non è un segnaposto come gli altri: se la voce ha forme plurali,
 * `count` decide QUALE forma, tramite `Intl.PluralRules`. Vedi `translate`.
 */
export type TranslationVars = Record<string, string | number>
