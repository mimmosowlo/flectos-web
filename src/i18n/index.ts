// Il livello i18n: da qui passa OGNI stringa che l'utente legge.
//
// Uso nei componenti:
//
//   const { t } = useTranslation()
//   <button>{t('settings.language.title')}</button>
//
// Uso fuori da React (store, lib, messaggi di errore):
//
//   import { t } from '../i18n'
//   setError(t('chat.send.failed'))
//
// La seconda forma legge la lingua corrente dallo store a ogni chiamata invece
// di riceverla come parametro: è ciò che permette di tradurre i messaggi di
// errore che nascono in `lib/`, fuori da qualsiasi componente. Sono un terzo
// delle stringhe del progetto (23 file su 102), ed è il motivo per cui `t()`
// esiste anche fuori da `useTranslation`.
import { useCallback } from 'react'
import { useLocaleStore } from '../store/localeStore'
import { DEFAULT_LOCALE, dictionaries, type Locale, type TranslationKey } from './locales'
import { PUBLIC_PATH_LOCALE, percorsoPerLingua } from './publicPath'
import type { PluralForms, TranslationValue, TranslationVars } from './types'

export type { Locale, TranslationKey } from './locales'
export { DEFAULT_LOCALE, LOCALE_LABELS, SUPPORTED_LOCALES } from './locales'
export { browserLanguages, detectLocale } from './detect'
export type { PluralForms, TranslationValue, TranslationVars } from './types'

// `Intl.PluralRules` costruisce una tabella di regole leggendo i dati CLDR del
// browser: non è gratis. Si costruisce una volta per lingua e si riusa — la
// stessa istanza risponde per qualunque numero.
const regolePlurali = new Map<Locale, Intl.PluralRules>()

function regolePer(locale: Locale): Intl.PluralRules {
  let regole = regolePlurali.get(locale)
  if (!regole) {
    regole = new Intl.PluralRules(locale)
    regolePlurali.set(locale, regole)
  }
  return regole
}

/**
 * Sceglie la forma plurale giusta per `count` nella lingua data.
 *
 * La categoria la decide `Intl.PluralRules` leggendo i dati CLDR del browser,
 * non una tabella scritta a mano: è ciò che rende questa funzione già corretta
 * per una lingua futura con più di due forme plurali. Il ripiego su `other`
 * copre il caso in cui una voce dichiari meno forme di quelle che la lingua
 * usa — meglio una frase leggermente sbagliata che un buco nell'interfaccia.
 */
export function selectPluralForm(
  forms: PluralForms,
  locale: Locale,
  count: number,
): string {
  const categoria = regolePer(locale).select(count) as keyof PluralForms
  return forms[categoria] ?? forms.other
}

/** Un segnaposto: `{nome}`, dove `nome` è una parola. */
const SEGNAPOSTO = /\{(\w+)\}/g

/**
 * Lo stesso segnaposto, per il controllo finale. Deliberatamente SENZA /g.
 *
 * `.test()` su una regex con /g conserva `lastIndex` fra una chiamata e
 * l'altra: la prima interrogazione avanza l'indice, la seconda riparte da lì e
 * NON trova un segnaposto che c'è. È il difetto per cui un controllo di
 * sicurezza smette di controllare restando verde. Qui la regex di ricerca e
 * quella di verifica sono due oggetti distinti, e quella di verifica è
 * immutabile per costruzione.
 */
const SEGNAPOSTO_RIMASTO = /\{\w+\}/

/**
 * Sostituisce i segnaposto `{nome}` col valore corrispondente.
 *
 * Una sola sintassi per tutto: il numero di un plurale è `{count}` come
 * qualunque altro valore. Avevo previsto un `#` dedicato ai plurali, l'ho
 * tolto: due sintassi per la stessa cosa vogliono dire due casi da ricordare,
 * due punti in cui sbagliare e un test in più per distinguerli.
 *
 * Una PASSATA SOLA, con `replace` e una callback. La versione ovvia — un ciclo
 * di `split`/`join` per ogni variabile — riscansiona ciò che ha appena
 * inserito: un valore che contiene una graffa verrebbe risostituito, e il
 * risultato dipenderebbe dall'ordine delle chiavi in `vars`. Qui un valore
 * inserito è testo definitivo, mai un secondo segnaposto.
 */
export function interpolate(template: string, vars?: TranslationVars): string {
  const out = vars
    ? template.replace(SEGNAPOSTO, (intero, nome: string) => {
        // `hasOwnProperty` e non `vars[nome]`: un `{constructor}` in una frase
        // troverebbe la funzione omonima ereditata da Object.prototype e la
        // stamperebbe nell'interfaccia. Il segnaposto resta visibile e la
        // guardia qui sotto lo segnala, che è il comportamento giusto.
        if (!Object.prototype.hasOwnProperty.call(vars, nome)) return intero
        return String(vars[nome])
      })
    : template

  // Un segnaposto rimasto tale è un difetto che a schermo si vede come
  // "{name}" in mezzo alla frase. Le chiavi tipizzate impediscono il caso
  // comune (chiave inesistente), non questo (valore non passato): qui lo si
  // segnala in sviluppo. In produzione `console.*` è soppresso da main.tsx,
  // quindi non resta nemmeno un log per l'utente.
  if (import.meta.env.DEV && SEGNAPOSTO_RIMASTO.test(out)) {
    console.warn(`[i18n] segnaposto non sostituito: ${out}`)
  }
  return out
}

/**
 * Risolve una voce di dizionario già scelta: forme plurali e segnaposto.
 *
 * Estratta da `translate` per poterla testare da sola, con voci inventate: il
 * percorso dei plurali va provato PRIMA che esista la prima chiave plurale
 * reale, altrimenti arriva in produzione senza essere mai stato eseguito. È
 * anche il punto in cui si vede perché `count` non è un segnaposto come gli
 * altri: non si limita a finire nella frase, sceglie QUALE frase.
 */
export function resolveValue(
  valore: TranslationValue,
  locale: Locale,
  vars?: TranslationVars,
): string {
  if (typeof valore === 'string') return interpolate(valore, vars)

  // Voce con plurali. Senza un `count` numerico non c'è una forma da
  // scegliere: `other` è l'unica presente in ogni lingua, quindi è l'unica
  // risposta possibile.
  const count = vars?.count
  if (typeof count !== 'number') return interpolate(valore.other, vars)
  return interpolate(selectPluralForm(valore, locale, count), vars)
}

/**
 * Traduce una chiave nella lingua data.
 *
 * Il ramo `valore === undefined` è irraggiungibile dal codice normale, perché
 * `TranslationKey` è derivato dal dizionario inglese e `it.ts` è obbligato a
 * copiarlo: TypeScript lo garantisce a monte. Resta come rete per quando un
 * dizionario arriverà da fuori (un caricamento lazy, un test con un dizionario
 * finto). In quel caso si mostra la chiave: un `'chat.send.failed'` a schermo
 * è brutto ma è diagnosticabile, una stringa vuota no.
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  const dizionario = dictionaries[locale] ?? dictionaries[DEFAULT_LOCALE]
  const valore: TranslationValue | undefined = dizionario[key]
  if (valore === undefined) return key
  return resolveValue(valore, locale, vars)
}

/**
 * Traduce nella lingua corrente, fuori da React.
 *
 * Legge lo store a ogni chiamata invece di catturare la lingua: chi la usa è
 * codice che gira quando l'utente compie un'azione (un `catch`, un handler),
 * non una funzione che disegna l'interfaccia, quindi non ha bisogno di
 * ri-renderizzare quando la lingua cambia — e non deve essere un hook.
 */
export function t(key: TranslationKey, vars?: TranslationVars): string {
  return translate(localeAttivo(), key, vars)
}

/**
 * La lingua in vigore su questa pagina.
 *
 * L'ordine non è arbitrario: se il percorso dichiara una lingua, quella VINCE
 * sulla preferenza salvata. Chi apre `/it/#/privacy` ha ricevuto quel link in
 * italiano, e mostrargli inglese perché un'altra volta ha scelto inglese in
 * Impostazioni sarebbe una sorpresa. La preferenza resta intatta e torna a
 * valere appena si esce dal percorso con prefisso (che è dove vive l'app).
 */
function localeAttivo(): Locale {
  return PUBLIC_PATH_LOCALE ?? useLocaleStore.getState().locale
}

/**
 * Traduce nella lingua corrente, dentro un componente.
 *
 * La lingua arriva dallo store come dipendenza, quindi cambiarla ridisegna il
 * componente: è questo che rende il cambio di lingua immediato, senza ricaricare
 * la pagina.
 */
export function useTranslation() {
  const preferita = useLocaleStore((s) => s.locale)
  const setLocale = useLocaleStore((s) => s.setLocale)
  const locale = PUBLIC_PATH_LOCALE ?? preferita
  const t = useCallback(
    (key: TranslationKey, vars?: TranslationVars) => translate(locale, key, vars),
    [locale],
  )
  return { t, locale, setLocale }
}

/**
 * Cambia lingua da un'interfaccia pubblica, tenendo URL e preferenza allineati.
 *
 * Fa DUE cose, e servono entrambe:
 *
 * 1. salva la preferenza, perché è quella che vale dentro l'app;
 * 2. se siamo su una pagina pubblica con prefisso (`/it/`), carica il percorso
 *    dell'altra lingua. Senza questo passaggio la preferenza cambierebbe ma la
 *    pagina resterebbe nella lingua del percorso — perché è il percorso a
 *    vincere — e il pulsante sembrerebbe rotto.
 *
 * Il frammento si conserva, così chi sta leggendo `/#/privacy` resta sulla
 * privacy tradotta invece di finire sulla home.
 */
export function useChangeLocale() {
  const setLocale = useLocaleStore((s) => s.setLocale)
  return useCallback(
    (l: Locale) => {
      setLocale(l)
      if (PUBLIC_PATH_LOCALE !== null && typeof window !== 'undefined') {
        window.location.assign(percorsoPerLingua(l, window.location.hash))
      }
    },
    [setLocale],
  )
}
