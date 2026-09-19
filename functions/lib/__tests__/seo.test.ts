// La tabella SEO deve continuare a combaciare con `index.html`.
//
// Questo test esiste per un guasto che non produce nessun errore. La Function
// riscrive la `<head>` sostituendo i valori inglesi con quelli della lingua
// richiesta, e li trova per stringa. Se qualcuno cambia il titolo in
// `index.html` e non nella tabella, la sostituzione non trova più niente:
// l'HTML esce invariato e `/it/` mostra la pagina INGLESE con `lang="it"`.
//
// Nessuno se ne accorge: la pagina risponde 200, i test del client passano, il
// sito funziona. Si vede solo guardando `/it/` in un browser, e solo se si sa
// cosa guardare. Da qui la guardia: ogni valore inglese elencato nella tabella
// deve esistere alla lettera in `index.html`, il numero di volte dichiarato.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SEO, contaOccorrenze, htmlLocalizzato, sostituzioniPer } from '../seo'
import { LINGUE_SEO, linguaDaPercorso } from '../lingua'

const indexHtml = readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8')

describe('la tabella SEO combacia con index.html', () => {
  it('il file esiste ed è quello giusto', () => {
    // Guardia sul guardiano: se il percorso fosse sbagliato, `readFileSync`
    // lancerebbe — ma se leggesse un file vuoto i test sotto passerebbero a
    // vuoto. Quindi si controlla che dentro ci sia il documento.
    expect(indexHtml).toContain('<!DOCTYPE html>')
    expect(indexHtml.length).toBeGreaterThan(1000)
  })

  it.each(sostituzioniPer('it').map((s) => [s.da, s.minimo] as const))(
    'il testo da sostituire esiste, almeno %i volta/e: %s',
    (da, minimo) => {
      expect(contaOccorrenze(indexHtml, da)).toBeGreaterThanOrEqual(minimo)
    },
  )

  /**
   * Le sostituzioni non devono sovrapporsi.
   *
   * Se il valore di una sostituzione contenesse il testo di un'altra,
   * l'ordine di applicazione cambierebbe il risultato: un guasto che dipende
   * dall'ordine è un guasto che si manifesta a intermittenza.
   */
  it('nessuna sostituzione contiene il testo di un’altra', () => {
    const testi = sostituzioniPer('it').map((s) => s.da)
    for (const a of testi) {
      for (const b of testi) {
        if (a === b) continue
        expect(a.includes(b), `«${a}» contiene «${b}»`).toBe(false)
      }
    }
  })

  it('i valori italiani sono tutti diversi da quelli inglesi', () => {
    // Se una traduzione fosse rimasta identica all'inglese, la sostituzione
    // sarebbe un no-op silenzioso e il test sopra non lo vedrebbe.
    const it = SEO.it
    const en = SEO.en
    expect(it.title).not.toBe(en.title)
    expect(it.description).not.toBe(en.description)
    expect(it.ogTitle).not.toBe(en.ogTitle)
    expect(it.ogImageAlt).not.toBe(en.ogImageAlt)
    expect(it.noscriptIntro).not.toBe(en.noscriptIntro)
    expect(it.noscriptBody).not.toBe(en.noscriptBody)
    expect(it.canonical).not.toBe(en.canonical)
    expect(it.lang).not.toBe(en.lang)
    expect(it.ogLocale).not.toBe(en.ogLocale)
  })

  it('l’inglese non si riscrive: è già index.html', () => {
    expect(sostituzioniPer('en')).toEqual([])
    expect(htmlLocalizzato(indexHtml, 'en')).toBe(indexHtml)
  })

  it('l’italiano riscrive lang, titolo, descrizione e canonical', () => {
    const it = htmlLocalizzato(indexHtml, 'it')
    expect(it).toContain('<html lang="it">')
    expect(it).toContain(`<title>${SEO.it.title}</title>`)
    expect(it).toContain(SEO.it.description)
    expect(it).toContain(`<link rel="canonical" href="${SEO.it.canonical}" />`)
    expect(it).toContain(`<meta property="og:url" content="${SEO.it.canonical}" />`)
    // L'inglese non deve restare da nessuna parte nella testa.
    expect(it).not.toContain(`<title>${SEO.en.title}</title>`)
    expect(it).not.toContain(SEO.en.description)
  })

  /**
   * `og:locale` si SCAMBIA con la sua alternativa.
   *
   * Il difetto da impedire non è una riga mancante: è una pagina che dichiara
   * `og:locale` italiano e si tiene `og:locale:alternate` italiano, cioè dice
   * di esistere due volte nella stessa lingua e mai in inglese. Un'anteprima
   * che nessuno guarda finché non è già sbagliata ovunque.
   */
  it('og:locale e la sua alternativa si scambiano su /it/', () => {
    const it = htmlLocalizzato(indexHtml, 'it')
    expect(it).toContain(`<meta property="og:locale" content="${SEO.it.ogLocale}" />`)
    expect(it).toContain(`<meta property="og:locale:alternate" content="${SEO.en.ogLocale}" />`)
    expect(it).not.toContain(`<meta property="og:locale" content="${SEO.en.ogLocale}" />`)
    expect(it).not.toContain(`<meta property="og:locale:alternate" content="${SEO.it.ogLocale}" />`)
  })

  /**
   * Il difetto che una sostituzione globale avrebbe prodotto.
   *
   * `https://flectos.com/` compare anche negli `hreflang`, dove deve restare
   * l'URL inglese: quelli dichiarano le varianti, non sé stessi. Sostituendolo
   * ovunque, la pagina italiana avrebbe dichiarato che l'italiano è su `/`.
   */
  it('gli hreflang puntano ancora all’inglese su /it/', () => {
    const it = htmlLocalizzato(indexHtml, 'it')
    expect(it).toContain('<link rel="alternate" hreflang="en" href="https://flectos.com/" />')
    expect(it).toContain('<link rel="alternate" hreflang="it" href="https://flectos.com/it/" />')
    expect(it).toContain('<link rel="alternate" hreflang="x-default" href="https://flectos.com/" />')
  })
})

describe('riconoscimento della lingua dal percorso', () => {
  it('c’è più di una lingua servita', () => {
    expect(LINGUE_SEO.length).toBeGreaterThan(1)
  })

  it.each([
    ['/it/', 'it'],
    ['/it', 'it'],
    ['/en/', 'en'],
    ['/en', 'en'],
  ])('%s → %s', (percorso, atteso) => {
    expect(linguaDaPercorso(percorso)).toBe(atteso)
  })

  it.each([
    // La radice NON è "inglese per forza": è anche l'app di un utente
    // autenticato, e dichiararla inglese toglierebbe la lingua alla chat.
    '/',
    '/login',
    '/drive',
    '/it/privacy',
    '/it/altro',
    '/assets/index-abc.js',
    '/xyz/',
    '/it//',
  ])('non è una lingua: %s', (percorso) => {
    expect(linguaDaPercorso(percorso)).toBeNull()
  })

  it('una lingua non supportata non è una lingua', () => {
    expect(linguaDaPercorso('/de/')).toBeNull()
    expect(linguaDaPercorso('/fr')).toBeNull()
  })
})

// I due gemelli: `functions/lib/lingua.ts` e `src/i18n/publicPath.ts`. Vedi il
// commento in `lingua.ts` sul perché sono due file e non uno.
describe('i due gemelli client/Function restano allineati', () => {
  it('servono le stesse lingue', async () => {
    const { SUPPORTED_LOCALES } = await import('../../../../src/i18n/locales')
    expect([...LINGUE_SEO].sort()).toEqual([...SUPPORTED_LOCALES].sort())
  })

  it('riconoscono gli stessi percorsi', async () => {
    const { localeDaPercorso } = await import('../../../../src/i18n/publicPath')
    const casi = [
      '/',
      '/it',
      '/it/',
      '/en',
      '/en/',
      '/IT/',
      '/de/',
      '/login',
      '/it/privacy',
      '/it//',
      '/assets/x.js',
      '/s/abc',
    ]
    for (const caso of casi) {
      expect(localeDaPercorso(caso), `divergono su ${caso}`).toBe(linguaDaPercorso(caso))
    }
  })
})
