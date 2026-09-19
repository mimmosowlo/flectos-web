// La lingua indicata dal percorso, lato client.
//
// Il gemello lato Function è `functions/lib/lingua.ts`: vedi lì il perché della
// duplicazione e il test che le tiene allineate.
//
// Serve a una cosa sola e precisa: una pagina pubblica con il prefisso
// (`/it/#/privacy`) deve mostrarsi in quella lingua **anche se la preferenza
// dell'utente è un'altra**, e senza sovrascrivere la preferenza. Sono due cose
// diverse e vanno tenute separate:
//
//   - la lingua della PAGINA la decide l'URL, perché è nell'URL che è stata
//     condivisa e perché canonical e hreflang devono dire la verità;
//   - la lingua dell'APP la decide la preferenza dell'utente, salvata sul
//     dispositivo.
//
// Se il percorso scrivesse nella preferenza, entrare in `/it/` e poi passare
// alla chat lascerebbe l'app in italiano a chi ha scelto inglese: un difetto che
// si manifesta lontano dalla sua causa.
import { SUPPORTED_LOCALES, type Locale } from './locales'

/** La lingua indicata dal percorso, o `null` se il percorso non ne indica una. */
export function localeDaPercorso(pathname: string): Locale | null {
  const m = /^\/([a-z]{2})\/?$/.exec(pathname)
  if (!m) return null
  return SUPPORTED_LOCALES.includes(m[1] as Locale) ? (m[1] as Locale) : null
}

/**
 * La lingua della pagina, decisa una volta al caricamento.
 *
 * Costante e non funzione: con HashRouter il percorso del documento non cambia
 * mai durante la navigazione interna (cambia solo il frammento), quindi la
 * lingua della pagina non può cambiare senza un ricaricamento. Rileggerla a
 * ogni `t()` sarebbe lavoro ripetuto per un valore immobile.
 */
export const PUBLIC_PATH_LOCALE: Locale | null =
  typeof location === 'undefined' ? null : localeDaPercorso(location.pathname)

/**
 * L'URL da caricare per mostrare la pagina pubblica in `locale`.
 *
 * L'inglese va alla RADICE e non a `/en/`: `/` è l'URL canonico della versione
 * inglese (il canonical in index.html lo dichiara), quindi mandare l'utente su
 * `/en/` lo porterebbe su un alias. Il frammento si conserva: chi sta leggendo
 * `/#/privacy` e passa all'italiano deve finire su `/#/privacy` tradotto, non
 * sulla home.
 */
export function percorsoPerLingua(locale: Locale, hash: string): string {
  return (locale === 'en' ? '/' : `/${locale}/`) + hash
}
