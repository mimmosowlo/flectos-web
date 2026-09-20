// La sitemap generata deve restare valida e restare UNICA.
//
// Due cose da difendere, e la seconda è quella che si dimentica:
//
//  1. la forma — `lastmod` nel formato che la specifica accetta, un `<url>` per
//     lingua, l'annotazione `hreflang` completa su OGNI url;
//  2. l'unicità — se qualcuno rimettesse `public/sitemap.xml`, Vite lo
//     copierebbe in `dist/` e la build lo riscriverebbe (o non lo riscriverebbe
//     più, a seconda dell'ordine dei plugin). Due sorgenti per lo stesso file
//     servito è esattamente il guasto da cui si veniva: una data ferma che
//     nessuno nota.
import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { generaSitemap } from '../sitemap'
import { LINGUE_SEO } from '../lingua'
import { SEO } from '../seo'

const LASTMOD = '2026-09-19'
const xml = generaSitemap(LASTMOD)

describe('la sitemap generata', () => {
  it('ha la dichiarazione XML per prima', () => {
    // Un commento o uno spazio prima della dichiarazione rende il documento
    // malformato per un parser stretto, e la sitemap viene scartata intera.
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true)
  })

  it('ha un <url> per ogni lingua servita, e nessuno in più', () => {
    expect(xml.split('<url>').length - 1).toBe(LINGUE_SEO.length)
    expect(xml.split('</url>').length - 1).toBe(LINGUE_SEO.length)
  })

  it.each(LINGUE_SEO)('la lingua %s è presente col suo canonical', (lingua) => {
    expect(xml).toContain(`<loc>${SEO[lingua].canonical}</loc>`)
  })

  /**
   * L'annotazione `hreflang` è la stessa su ogni `<url>`.
   *
   * È il requisito che si sbaglia più spesso: le varianti devono elencarsi tutte
   * a vicenda, sé stesse comprese. Un elenco parziale su una sola delle pagine
   * fa scartare a Google l'intero gruppo, in silenzio.
   */
  it('ogni url elenca tutte le varianti, sé stesso compreso', () => {
    const blocchi = xml
      .split('<url>')
      .slice(1)
      .map((b) => b.split('</url>')[0])
    expect(blocchi).toHaveLength(LINGUE_SEO.length)
    for (const blocco of blocchi) {
      for (const lingua of LINGUE_SEO) {
        expect(blocco).toContain(
          `<xhtml:link rel="alternate" hreflang="${lingua}" href="${SEO[lingua].canonical}" />`,
        )
      }
      expect(blocco).toContain(
        `<xhtml:link rel="alternate" hreflang="x-default" href="${SEO.en.canonical}" />`,
      )
      expect(blocco).toContain(`<lastmod>${LASTMOD}</lastmod>`)
    }
  })

  it('x-default è una delle pagine elencate, non un terzo URL', () => {
    const canonici = LINGUE_SEO.map((l) => SEO[l].canonical)
    const m = /hreflang="x-default" href="([^"]+)"/.exec(xml)
    expect(m).not.toBeNull()
    expect(canonici).toContain(m![1])
  })

  it('dichiara il namespace xhtml che gli xhtml:link richiedono', () => {
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"')
  })

  it('non contiene date scritte a mano oltre a quella passata', () => {
    // Se una data restasse nel modello, tornerebbe la sitemap ferma di prima.
    const date = xml.match(/\d{4}-\d{2}-\d{2}/g) ?? []
    expect(new Set(date)).toEqual(new Set([LASTMOD]))
  })
})

describe('il lastmod viene validato', () => {
  it.each(['19-09-2026', '2026/09/19', '2026-09-19T00:00:00Z', 'oggi', ''])(
    'rifiuta %s',
    (cattivo) => {
      // Lancia invece di ripiegare: succede a build time, dove un errore si
      // vede. Una data inventata finirebbe pubblicata e non la noterebbe
      // nessuno.
      expect(() => generaSitemap(cattivo)).toThrow(/YYYY-MM-DD/)
    },
  )

  it('accetta la forma corretta', () => {
    expect(() => generaSitemap('2026-01-01')).not.toThrow()
  })
})

describe('la sitemap ha una sola sorgente', () => {
  it('non esiste più il file statico public/sitemap.xml', () => {
    const statico = fileURLToPath(new URL('../../../public/sitemap.xml', import.meta.url))
    expect(existsSync(statico)).toBe(false)
  })
})
