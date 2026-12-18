// I testi della `<head>` per lingua, e la loro sostituzione nell'HTML servito.
//
// Perché una tabella e non un `index.html` per lingua. Cloudflare Pages serve un
// file statico per `/`; per `/it/` la Function deve costruire la risposta, e
// l'unico modo di non duplicare l'intero documento (che poi diverge) è
// riscrivere i pochi valori che cambiano. La tabella è il secondo posto in cui
// vivono quei valori, e un secondo posto può divergere: da qui il test
// `functions/lib/__tests__/seo.test.ts`, che pretende che OGNI valore inglese
// elencato qui esista alla lettera in `index.html`. Se qualcuno cambia il titolo
// nel file e non qui, il test si rompe invece di lasciare una sostituzione a
// vuoto — che sarebbe invisibile: la pagina uscirebbe in inglese su `/it/`.
//
// Gli inglesi NON li ho riscritti: sono letti da index.html e sono qui perché
// servono come chiave di ricerca. Gli italiani sono il testo che c'era prima di
// tradurre, non una ritraduzione.
import type { LinguaSeo } from './lingua.ts'

export interface HeadLocalizzata {
  lang: string
  title: string
  description: string
  /** `og:title` e `twitter:title`: lo stesso valore in entrambi, come in index.html. */
  ogTitle: string
  ogImageAlt: string
  noscriptIntro: string
  noscriptBody: string
  /** URL canonico e `og:url` per questa lingua. */
  canonical: string
  /**
   * `og:locale` di questa lingua, nel formato `lingua_PAESE` della specifica
   * Open Graph — che NON è il formato di `hreflang` (`it`, non `it_IT`).
   * Averne due scritture diverse per la stessa lingua è scomodo ma è il
   * contratto delle due specifiche, e uniformarle romperebbe l'una o l'altra.
   */
  ogLocale: string
}

const BASE = 'https://flectos.com'

export const SEO: Record<LinguaSeo, HeadLocalizzata> = {
  en: {
    lang: 'en',
    title: 'Flectos: private encrypted messaging, with no account and no phone number',
    description:
      'FLECTOS: private encrypted messaging on Nostr. No central server, no data collection.',
    ogTitle: 'Flectos: private messaging, no account and no phone number',
    ogImageAlt:
      'Flectos, private and encrypted messaging, with no account and no phone number',
    noscriptIntro: 'Private encrypted messaging on Nostr.',
    noscriptBody:
      'FLECTOS is a PWA: encrypting messages locally on your device needs JavaScript and the Web Crypto API. Enable JavaScript and reload the page.',
    canonical: `${BASE}/`,
    ogLocale: 'en_US',
  },
  it: {
    lang: 'it',
    title: 'Flectos: messaggistica privata e cifrata, senza account né numero',
    description:
      'FLECTOS: messaggistica privata cifrata su Nostr. Nessun server centrale, nessuna raccolta dati.',
    ogTitle: 'Flectos: messaggistica privata, senza account e senza numero',
    ogImageAlt: 'Flectos, messaggistica privata e cifrata, senza account né numero',
    noscriptIntro: 'Messaggistica privata cifrata su Nostr.',
    noscriptBody:
      'FLECTOS è una PWA: per cifrare i messaggi localmente sul tuo dispositivo servono JavaScript e Web Crypto API attivi. Abilita JavaScript e ricarica la pagina.',
    canonical: `${BASE}/it/`,
    ogLocale: 'it_IT',
  },
}

/**
 * Una sostituzione da applicare all'HTML, presa da `SEO`.
 *
 * `da` è una stringa che DEVE esistere in `index.html`: il test lo verifica.
 * `a` è il valore per la lingua di destinazione.
 */
export interface Sostituzione {
  da: string
  a: string
  /** Quante volte `da` deve comparire: serve a scoprire un `da` ambiguo. */
  minimo: number
}

/**
 * Le sostituzioni per portare l'HTML da inglese alla lingua `lingua`.
 *
 * Per l'inglese non ce ne sono: `index.html` È la versione inglese, e
 * riscriverla con gli stessi valori sarebbe lavoro che non cambia un byte.
 * Tenerlo esplicito evita anche il rischio opposto, cioè una sostituzione
 * identica che sembra fare qualcosa.
 *
 * Canonical e `og:url` si sostituiscono in modo MIRATO, con il tag intero, e non
 * sostituendo `https://flectos.com/`: quell'URL compare anche negli `hreflang`,
 * dove deve restare l'URL inglese a prescindere dalla pagina che si sta
 * servendo. Una sostituzione globale li avrebbe corrotti tutti.
 */
export function sostituzioniPer(lingua: LinguaSeo): Sostituzione[] {
  if (lingua === 'en') return []
  const en = SEO.en
  const a = SEO[lingua]
  return [
    { da: `<html lang="${en.lang}">`, a: `<html lang="${a.lang}">`, minimo: 1 },
    { da: `<title>${en.title}</title>`, a: `<title>${a.title}</title>`, minimo: 1 },
    // description: 4 occorrenze (meta description, og:description,
    // twitter:description, JSON-LD).
    { da: en.description, a: a.description, minimo: 4 },
    // og:title + twitter:title.
    { da: en.ogTitle, a: a.ogTitle, minimo: 2 },
    { da: en.ogImageAlt, a: a.ogImageAlt, minimo: 1 },
    { da: en.noscriptIntro, a: a.noscriptIntro, minimo: 1 },
    { da: en.noscriptBody, a: a.noscriptBody, minimo: 1 },
    {
      da: `<link rel="canonical" href="${en.canonical}" />`,
      a: `<link rel="canonical" href="${a.canonical}" />`,
      minimo: 1,
    },
    {
      da: `<meta property="og:url" content="${en.canonical}" />`,
      a: `<meta property="og:url" content="${a.canonical}" />`,
      minimo: 1,
    },
    // og:locale — uno SCAMBIO, non due sostituzioni indipendenti: la lingua
    // servita diventa quella principale e l'inglese scende fra le alternative.
    //
    // Funziona per costruzione anche con più di due lingue, e vale la pena
    // vedere perché. `index.html` è la versione inglese, quindi elenca come
    // alternative TUTTE le altre lingue. Servendo `/fr/`, la prima riga rende
    // principale `fr_FR` e la seconda trasforma la sua vecchia riga di
    // alternativa in `en_US`: le altre alternative (`it_IT`) restano dove
    // sono, ed è giusto che restino. Nessun elenco da ricostruire a mano.
    {
      da: `<meta property="og:locale" content="${en.ogLocale}" />`,
      a: `<meta property="og:locale" content="${a.ogLocale}" />`,
      minimo: 1,
    },
    {
      da: `<meta property="og:locale:alternate" content="${a.ogLocale}" />`,
      a: `<meta property="og:locale:alternate" content="${en.ogLocale}" />`,
      minimo: 1,
    },
  ]
}

/** Quante volte `ago` compare in `pagliaio`. */
export function contaOccorrenze(pagliaio: string, ago: string): number {
  if (!ago) return 0
  return pagliaio.split(ago).length - 1
}

/**
 * Riscrive l'HTML della SPA per la lingua richiesta.
 *
 * Se una sostituzione non trova il suo testo, l'HTML esce invariato in quel
 * punto: la pagina rimarrebbe inglese sotto `/it/`, che è peggio di un errore
 * perché non si vede. La Function non può far fallire la richiesta per questo
 * (l'utente non ha colpa), quindi la garanzia vive nel test, non qui.
 */
export function htmlLocalizzato(html: string, lingua: LinguaSeo): string {
  let out = html
  for (const { da, a } of sostituzioniPer(lingua)) {
    out = out.split(da).join(a)
  }
  return out
}
