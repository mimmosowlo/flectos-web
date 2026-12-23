// FL-33 (audit 2026-09-21): da quale host un link di condivisione può far
// partire una richiesta, senza chiedere niente all'utente.
//
// Il problema non è il blob: è CHI lo scarica. Il parametro `srv=` di un link
// `/s/<sha>?k=…&srv=…` è scelto da chi manda il link, ed è validato solo come
// `https://`. Aprendo il link, il browser del DESTINATARIO contatta quell'host
// prima di qualunque consenso: chi lo gestisce impara l'indirizzo IP, che il
// link è stato aperto, e quando. Sono metadati, e il destinatario non ha fatto
// niente per meritarli — ha solo aperto un link che gli è arrivato.
//
// La regola qui è quella già usata per gli avatar remoti (`showExternalAvatars`,
// default OFF): verso un host che l'utente non ha scelto, si CHIEDE. Verso il
// proprio server no: non c'è nessun terzo da avvisare, e un prompt in più su
// ogni link condiviso sarebbe attrito senza contropartita.
//
// Il modulo è puro e l'origine dell'app è un parametro (non `window`): la regola
// si prova senza un DOM, ed è la parte che deve restare vera.
/** L'origin (`https://host[:porta]`) di un URL, o null se non è un https valido. */
export function origineDi(url: string): string | null {
  try {
    const u = new URL(url)
    // Solo https: un link che punta a http in chiaro non va contattato affatto.
    return u.protocol === 'https:' ? u.origin : null
  } catch {
    return null
  }
}

/** L'host da MOSTRARE all'utente nel prompt (senza schema né percorso), o ''. */
export function hostDi(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/**
 * True se per contattare `serverLink` serve il consenso esplicito dell'utente.
 *
 * Fail-closed sull'URL non interpretabile: se non si capisce dove si sta per
 * andare, non si va. È l'unico caso in cui il prompt compare anche per un link
 * malformato, e va bene così: il link è rotto comunque.
 */
export function serveConsenso(
  serverLink: string,
  serverConfigurato: string | null,
  origineApp: string,
): boolean {
  const link = origineDi(serverLink)
  if (!link) return true
  // Il nostro stesso origin (il Blossom di default è `/blossom` sull'app): non è
  // un terzo e non c'è niente da rivelare che non sia già rivelato dall'app.
  if (origineDi(origineApp) === link) return false
  const configurato = serverConfigurato ? origineDi(serverConfigurato) : null
  return link !== configurato
}
