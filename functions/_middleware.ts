// Riscrittura della `<head>` per le pagine pubbliche con prefisso di lingua.
//
// Cosa fa: quando arriva una richiesta per `/en/` o `/it/`, serve l'HTML della
// SPA con `lang`, titolo, descrizione, Open Graph, JSON-LD, canonical e `og:url`
// della lingua richiesta. Per ogni altro percorso non fa niente e passa la
// richiesta avanti (`context.next()`).
//
// Perché è una Function e non due `index.html`. Pages serve un file statico per
// `/`; per `/it/` servirebbe un secondo documento intero, che dal primo giorno
// divergerebbe (una riga di copy cambiata solo in uno dei due). Qui l'HTML è uno
// e cambiano i pochi valori che dipendono dalla lingua.
//
// Perché NON è un redirect. Un redirect da `/it/` a `/` direbbe a Google che la
// pagina italiana non esiste, e l'hreflang dichiarato in `sitemap.xml`
// punterebbe a un URL che rimanda altrove: le due versioni linguistiche
// smetterebbero di essere varianti della stessa pagina. Serve un 200.
//
// Cosa NON fa, di proposito: non decide la lingua dell'APP. Quella resta la
// preferenza salvata sul dispositivo, e il percorso non la tocca. Vedi il
// commento in `src/i18n/publicPath.ts`.
//
// Nota sul perimetro: il middleware gira su OGNI richiesta, compresi asset e
// API. Il primo controllo è un `exec` su un percorso breve, e tutto ciò che non
// è `/en/` o `/it/` esce subito. Aggiungere lavoro prima di quel controllo
// rallenterebbe ogni asset del sito.
import { htmlLocalizzato } from './lib/seo'
import { linguaDaPercorso } from './lib/lingua'

export const onRequest: PagesFunction = async (context) => {
  const url = new URL(context.request.url)
  const lingua = linguaDaPercorso(url.pathname)
  if (!lingua) return context.next()

  // Solo GET/HEAD: su un altro metodo non c'è un documento da riscrivere, e
  // servirne uno al posto della risposta vera sarebbe peggio di un 404.
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    return context.next()
  }

  // Un URL solo per pagina: `/it` va a `/it/`.
  //
  // Entrambi servirebbero lo stesso documento, e due URL con lo stesso
  // contenuto sono due pagine che competono fra loro. Il canonical lo direbbe
  // comunque, ma dirlo DOPO aver servito la pagina è un rimedio; un 308 lo
  // dice prima e non lascia nascere la copia.
  //
  // 308 e non 301: conserva metodo e corpo per definizione, quindi non può
  // trasformare in GET una richiesta che GET non era. Qui arrivano solo GET e
  // HEAD, ma la scelta non dipende da un controllo fatto tre righe sopra.
  if (!url.pathname.endsWith('/')) {
    return Response.redirect(`${url.origin}${url.pathname}/${url.search}`, 308)
  }

  // L'HTML della SPA si prende dal file statico, così la riscrittura non duplica
  // il documento né la logica che lo genera.
  const risposta = await context.env.ASSETS.fetch(
    new Request(new URL('/index.html', url.origin).toString(), { method: 'GET' }),
  )
  if (!risposta.ok) return context.next()

  const headers = new Headers(risposta.headers)
  // Le intestazioni di sicurezza e di cache arrivano da `public/_headers`, che
  // Pages applica alla risposta di `/index.html`. Si ereditano invece di
  // riscriverle qui: una seconda copia della CSP sarebbe una seconda cosa da
  // tenere aggiornata, e la prima che si dimentica apre un buco.
  headers.set('Content-Type', 'text/html; charset=utf-8')
  // Il corpo è cambiato rispetto all'asset: una `Content-Length` ereditata
  // troncherebbe la risposta.
  headers.delete('Content-Length')

  const html = await risposta.text()
  const corpo = context.request.method === 'HEAD' ? null : htmlLocalizzato(html, lingua)
  return new Response(corpo, { status: 200, headers })
}
