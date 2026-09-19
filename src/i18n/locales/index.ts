// Registro delle lingue disponibili.
//
// Aggiungere una lingua = creare il file del dizionario e aggiungere UNA riga
// qui. Tutto il resto (tipo `Locale`, elenco per il selettore, fallback) ne
// deriva, quindi non esiste un secondo posto dove ricordarsi di aggiornare
// qualcosa. Vedi GLOSSARIO-i18n.md.
import { en, label as enLabel, type TranslationKey } from './en'
import { it, label as itLabel } from './it'

/**
 * I dizionari per codice lingua.
 *
 * L'ordine di inserimento è l'ordine in cui compaiono nel selettore: prima la
 * lingua di default, poi le altre.
 */
export const dictionaries = { en, it }

/** I codici lingua supportati, derivati dai dizionari. */
export type Locale = keyof typeof dictionaries

/**
 * Lingue offerte all'utente, nell'ordine di presentazione.
 *
 * `Object.keys` conserva l'ordine di inserimento per le chiavi non numeriche,
 * quindi aggiungere una lingua in fondo a `dictionaries` la aggiunge in fondo
 * al selettore, senza toccare altro.
 */
export const SUPPORTED_LOCALES = Object.keys(dictionaries) as Locale[]

/**
 * Lingua di default (GLOSSARIO §6): Flectos nasce in inglese.
 *
 * Non è solo "la prima della lista": è il ripiego quando la lingua del browser
 * non è fra quelle supportate, ed è la lingua in cui è scritto `en.ts`, cioè la
 * fonte delle chiavi. Cambiarla significa cambiare quale dizionario è completo
 * per costruzione, non solo l'ordine del selettore.
 */
export const DEFAULT_LOCALE: Locale = 'en'

/**
 * Il nome di ogni lingua NELLA LINGUA STESSA (endonimo).
 *
 * Non è un dizionario e non passa da `t()`: "Italiano" si scrive così anche
 * nell'interfaccia inglese. Un elenco di lingue tradotto negli esonimi
 * ("Italian", "Inglese") è illeggibile proprio per chi ha sbagliato lingua.
 */
export const LOCALE_LABELS: Record<Locale, string> = { en: enLabel, it: itLabel }

export type { TranslationKey }
