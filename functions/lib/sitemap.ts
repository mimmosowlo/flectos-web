// La sitemap, GENERATA e non scritta a mano.
//
// Perché. Il file statico che c'era prima aveva due difetti che non si vedono:
// il `lastmod` restava fermo alla data in cui qualcuno si era ricordato di
// aggiornarlo (era `2026-06-22` mentre il sito diventava bilingue), e l'elenco
// delle lingue era una terza copia di `LINGUE_SEO`, da tenere allineata a mano.
// Una sitemap che dichiara il falso è peggio di una assente: Google la usa per
// decidere quando ripassare, e una data vecchia dice «non è cambiato niente».
//
// Qui non c'è nessuna data e nessuna lingua scritta: gli URL vengono dai
// `canonical` della tabella SEO, gli `hreflang` da `LINGUE_SEO`, e il `lastmod`
// lo passa chi genera (la build lo prende dall'ultimo commit). Aggiungere una
// lingua resta UNA riga in `lingua.ts` più la sua voce in `seo.ts`.
//
// Vive in `functions/lib/` e non in `scripts/` perché è codice che legge la
// tabella SEO: stando accanto a lei, un cambio di `canonical` si porta dietro
// la sitemap senza che nessuno debba ricordarsene.
import { LINGUE_SEO } from './lingua.ts'
import { SEO } from './seo.ts'

/** `lastmod` valido per la specifica sitemap: la forma `YYYY-MM-DD` (W3C Datetime). */
const DATA_VALIDA = /^\d{4}-\d{2}-\d{2}$/

/**
 * L'URL inglese: è il canonical della radice ed è anche l'`x-default`.
 *
 * `x-default` è la variante da servire a chi non corrisponde a nessuna lingua
 * dichiarata. Deve essere una delle pagine elencate, non un terzo URL.
 */
const XDEFAULT = SEO.en.canonical

/**
 * I `<xhtml:link>` che collegano fra loro le varianti linguistiche.
 *
 * Sono gli STESSI su ogni `<url>`, di proposito: `hreflang` descrive il gruppo
 * di varianti, non la pagina che lo ospita, e ogni membro del gruppo deve
 * elencare tutti gli altri più sé stesso. Un elenco che cambia da una pagina
 * all'altra è il modo classico di far scartare l'annotazione a Google.
 */
function alternative(): string[] {
  const righe = LINGUE_SEO.map(
    (l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${SEO[l].canonical}" />`,
  )
  righe.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${XDEFAULT}" />`)
  return righe
}

/**
 * La sitemap completa, con `lastmod` uguale per tutte le varianti.
 *
 * La data è una sola perché la pagina è UNA, tradotta: `/` e `/it/` cambiano
 * insieme, allo stesso commit. Dare loro due date diverse suggerirebbe due
 * contenuti indipendenti, che è l'opposto di quanto dice l'`hreflang`.
 *
 * `lastmod` malformato LANCIA invece di ripiegare su oggi: succede a build
 * time, dove un errore si vede subito, e una data inventata finirebbe
 * pubblicata senza che nessuno se ne accorga più.
 */
export function generaSitemap(lastmod: string): string {
  if (!DATA_VALIDA.test(lastmod)) {
    throw new Error(`sitemap: lastmod deve essere YYYY-MM-DD, ricevuto "${lastmod}"`)
  }

  const url = (loc: string) =>
    [
      '  <url>',
      `    <loc>${loc}</loc>`,
      ...alternative(),
      `    <lastmod>${lastmod}</lastmod>`,
      '    <changefreq>weekly</changefreq>',
      '    <priority>1.0</priority>',
      '  </url>',
    ].join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- GENERATO dalla build (vite.config.ts → functions/lib/sitemap.ts).',
    '     Non modificare a mano: la prossima build lo riscrive. Le lingue e gli',
    '     URL vengono dalla tabella SEO, il lastmod dall’ultimo commit.',
    '',
    '     Le pagine legali non sono qui: vivono dietro il router a hash',
    '     (/#/privacy), e un frammento non è un URL distinto per un motore di',
    '     ricerca. Comparirebbero come duplicati della home. -->',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...LINGUE_SEO.map((l) => url(SEO[l].canonical)),
    '</urlset>',
    '',
  ].join('\n')
}
