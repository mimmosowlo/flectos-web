// Un messaggio a schermo che segue la lingua corrente.
//
// Il difetto che questo file esiste per rendere impossibile: un componente fa
// `setError(t('chat.resolve.notFoundRetry'))` e salva nello stato la FRASE
// GIÀ TRADOTTA. Quella frase è un valore come un altro, quindi non cambia più:
// l'utente cambia lingua e il messaggio d'errore resta nella lingua di prima,
// in mezzo a un'interfaccia tradotta. E resta così finché non ricarica — cioè
// proprio nel momento in cui un errore è a schermo e la lingua la si vuole
// cambiare per capirlo.
//
// La disciplina («ricordati di non salvare la frase») non regge: sono decine di
// punti, e il prossimo lo scriverà di nuovo. Qui l'invariante diventa
// STRUTTURALE: nello stato si salva un DESCRITTORE, e il testo si calcola al
// render, quindi segue la lingua per costruzione.
//
// Uso, e nota che il sito di visualizzazione non cambia di una riga:
//
//   const [errore, setErrore] = useMessaggio()
//   setErrore({ chiave: 'chat.resolve.notFoundRetry' })
//   setErrore({ chiave: 'x.y', vars: { status } })
//   setErrore({ testo: messaggioGrezzoDalServer })   // non traducibile
//   setErrore(null)                                  // nessun messaggio
//
//   {errore && <p>{errore}</p>}
//
// L'ultima riga è il motivo per cui il hook restituisce una STRINGA e non il
// descrittore: `{errore && <p>{errore}</p>}` è la forma in cui questi messaggi
// sono scritti in tutto il progetto, e un descrittore lì dentro farebbe
// esplodere React ("Objects are not valid as a React child"). Il descrittore
// resta privato, dentro il hook.
//
// `null` significa «nessun messaggio», come prima. Anche la stringa vuota
// continua a significare lo stesso, perché è falsy: i tre componenti che
// usavano `useState('')` non cambiano comportamento.
import { useCallback, useState } from 'react'
import { useTranslation } from './index'
import type { TranslationKey } from './locales'
import type { TranslationVars } from './types'

/**
 * Un messaggio da mostrare: o una CHIAVE da tradurre, o un TESTO già pronto.
 *
 * La variante `parti` serve ai messaggi COMPOSTI (l'esito di un upload è
 * «3 caricati · 1 troppo grande · errore del server»): non sono esprimibili come
 * una chiave sola perché contengono un pezzo che non è nostro, e risolverli al
 * momento del `set` li congelerebbe nella lingua di allora.
 *
 * La variante `testo` non è una scorciatoia: è l'unico modo corretto di gestire
 * ciò che non è nostro. Un `e.message` di una libreria, una risposta del server,
 * il motivo di un guasto di rete non si traducono — non sono chiavi e non
 * diventeranno mai chiavi. Forzarli in una chiave significherebbe inventare una
 * traduzione per un testo che non si conosce.
 */
export type Messaggio =
  | { chiave: TranslationKey; vars?: TranslationVars }
  | { testo: string }
  | { parti: Messaggio[]; sep?: string }

/** La firma di `t`, per poter risolvere un messaggio senza montare React. */
export type Traduttore = (chiave: TranslationKey, vars?: TranslationVars) => string

/**
 * Il testo da mostrare, dato il descrittore e un traduttore.
 *
 * PURA: prende il `t` come parametro invece di importarlo, così si prova senza
 * DOM e senza store. È la parte che può sbagliare — quale variante, cosa fare
 * con `null`, cosa fare con un testo vuoto — e non ha niente a che vedere con
 * React. Stesso schema di `spezzaTratti` in `Trans.tsx`.
 */
export function risolviMessaggio(
  messaggio: Messaggio | null | undefined,
  t: Traduttore,
): string | null {
  if (!messaggio) return null
  if ('testo' in messaggio) return messaggio.testo
  if ('parti' in messaggio) {
    // I pezzi si risolvono ORA, nella lingua corrente: è l'unico motivo per cui
    // questa variante esiste. Un messaggio composto (es. l'esito di un upload:
    // «3 caricati · 1 troppo grande · errore del server») non è esprimibile come
    // una chiave sola, perché contiene un pezzo che non è nostro.
    const pezzi = messaggio.parti
      .map((pezzo) => risolviMessaggio(pezzo, t))
      .filter((testo): testo is string => testo !== null && testo !== '')
    // Nessun pezzo utile → nessun messaggio, come il `|| null` che sostituisce.
    return pezzi.length > 0 ? pezzi.join(messaggio.sep ?? ' · ') : null
  }
  return t(messaggio.chiave, messaggio.vars)
}

/**
 * Da un errore lanciato al messaggio da mostrare.
 *
 * Sostituisce il ternario `e instanceof Error ? e.message : t('...')`, che
 * ricorre identico in una quindicina di punti. Il senso è sempre lo stesso e
 * vale la pena dirlo una volta: se l'errore porta un messaggio, quello è più
 * preciso di qualunque frase generica — ma è testo grezzo, quindi viaggia nella
 * variante `testo` e non viene toccato dalla traduzione. Solo quando un
 * messaggio non c'è si ricade sulla chiave tradotta.
 */
export function daErrore(
  e: unknown,
  chiave: TranslationKey,
  vars?: TranslationVars,
): Messaggio {
  return e instanceof Error ? { testo: e.message } : { chiave, vars }
}

/**
 * `[testo, setMessaggio]`, dove `testo` segue la lingua corrente.
 *
 * `useTranslation` è ciò che fa il lavoro: cambiando lingua il componente si
 * ridisegna, il hook risolve di nuovo il descrittore e il messaggio a schermo
 * cambia insieme a tutto il resto. Il descrittore non viene mai riesposto,
 * quindi non c'è modo di leggerlo al posto del testo.
 */
export function useMessaggio(): [string | null, (m: Messaggio | null) => void] {
  const { t } = useTranslation()
  const [descrittore, setDescrittore] = useState<Messaggio | null>(null)
  // `setDescrittore` di useState è già stabile, ma la firma pubblica no: senza
  // `useCallback` il setter cambierebbe identità a ogni render, e chi lo mette
  // in un `useEffect` dipenderebbe da un valore sempre nuovo.
  const set = useCallback((m: Messaggio | null) => setDescrittore(m), [])
  return [risolviMessaggio(descrittore, t), set]
}
