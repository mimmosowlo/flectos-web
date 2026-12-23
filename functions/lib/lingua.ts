// Le lingue servite da un percorso, per la Function.
//
// Il gemello lato client è `src/i18n/publicPath.ts`. Sono due file e non uno
// perché i due lati girano in ambienti diversi: questo viene typecheckato con
// `lib: ["ES2022"]` e senza DOM (tsconfig.functions.json), l'altro usa
// `location`. Un file condiviso dovrebbe soddisfare entrambi, e finirebbe per
// usare solo il minimo comune denominatore.
//
// La duplicazione è quindi una scelta, e la sua rete è un test che confronta i
// due comportamenti su una tabella di casi (`publicPath.test.ts`): così
// divergono ad alta voce invece che in silenzio. È lo stesso schema già usato
// nel progetto per i gemelli client/worker.

/** Le lingue che hanno un prefisso di percorso. */
export const LINGUE_SEO = ['en', 'it'] as const

export type LinguaSeo = (typeof LINGUE_SEO)[number]

/**
 * La lingua indicata dal percorso, o `null` se il percorso non ne indica una.
 *
 * `null` NON significa "inglese": significa «questo percorso non parla di
 * lingua», e chi chiama deve decidere da solo. È una distinzione che conta,
 * perché `/` e `/en/` finiscono per servire la stessa cosa ma il primo è anche
 * la chat di un utente autenticato: trattarlo come "inglese per forza"
 * significherebbe togliere la lingua all'app.
 *
 * Oggi i prefissi sono solo `/en/` e `/it/` esatti (con o senza barra finale),
 * perché le sotto-pagine pubbliche vivono nel frammento (`/it/#/privacy`) e un
 * frammento non arriva mai al server. Percorsi veri come `/it/privacy`
 * richiedono di cambiare il routing dell'app, non solo questo file.
 */
export function linguaDaPercorso(pathname: string): LinguaSeo | null {
  const m = /^\/([a-z]{2})\/?$/.exec(pathname)
  if (!m) return null
  return LINGUE_SEO.includes(m[1] as LinguaSeo) ? (m[1] as LinguaSeo) : null
}
