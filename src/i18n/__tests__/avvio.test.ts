// Rete 4: la lingua deve essere applicata all'AVVIO, non quando capita.
//
// Questo test nasce da un difetto vero, non da un'ipotesi. `document.documentElement.lang`
// lo assegna `store/localeStore` come effetto collaterale del proprio import. Se
// nessuno lo importa all'avvio, l'attributo resta quello scritto in index.html
// (`lang="it"`) su tutte le pagine pubbliche.
//
// È esattamente ciò che succedeva: il primo modulo a importare lo store era
// `ChatLayout`, che è caricato con `lazy()`. Su landing e login — cioè dove
// arriva chi non è ancora entrato — la lingua non veniva applicata affatto.
// Verificato in un browser vero: con `navigator.language = 'de-DE'`, `lang`
// restava `it`.
//
// Il difetto non produceva nessun errore e nessun test rosso: si vedeva solo
// misurando `lang` in un browser. Un test che legge il sorgente lo prende
// subito, e costa quanto una riga.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const main = readFileSync('src/main.tsx', 'utf8')

describe('la lingua è applicata all’avvio', () => {
  it('main.tsx importa lo store della lingua', () => {
    expect(main).toMatch(/import\s+'\.\/store\/localeStore'/)
  })

  it('l’import viene prima di React e prima del router', () => {
    // Non è pignoleria sull'ordine: `lang` dev'essere corretto prima che React
    // monti, altrimenti la prima schermata viene annunciata nella lingua
    // sbagliata e corretta subito dopo. Su uno screen reader si sente.
    const iLingua = main.indexOf("import './store/localeStore'")
    const iReact = main.indexOf("from 'react'")
    expect(iLingua).toBeGreaterThan(-1)
    expect(iReact).toBeGreaterThan(-1)
    expect(iLingua).toBeLessThan(iReact)
  })

  it('lo store applica `lang` e resta in ascolto', () => {
    const store = readFileSync('src/store/localeStore.ts', 'utf8')
    // L'assegnazione dell'attributo.
    expect(store).toMatch(/document\.documentElement\.lang\s*=/)
    // L'applicazione immediata e quella dopo la reidratazione da localStorage:
    // senza `subscribe`, il valore salvato non verrebbe mai applicato al DOM.
    expect(store).toMatch(/^applyActiveLocale\(useLocaleStore\.getState\(\)\.locale\)$/m)
    expect(store).toMatch(/useLocaleStore\.subscribe/)
  })

  /**
   * Su una pagina con prefisso, `lang` deve seguire il PERCORSO e non la
   * preferenza salvata.
   *
   * Il difetto, trovato da un controllo e2e su `/en/` con browser italiano: il
   * server serviva `lang="en"` e il client lo riscriveva con `it` un istante
   * dopo, perché applicava la lingua dello store (la preferenza) invece di
   * quella della pagina. A occhio non si vede — l'attributo non è visibile — e
   * si manifesta su uno screen reader che pronuncia l'inglese con le regole
   * italiane.
   *
   * La guardia è sintattica: `applyLocale` non deve essere chiamato diretto
   * dalla `subscribe` o all'avvio, ma sempre attraverso `applyActiveLocale`.
   */
  it('`lang` segue il percorso quando c’è un prefisso', () => {
    const store = readFileSync('src/store/localeStore.ts', 'utf8')
    expect(store).toMatch(/function applyActiveLocale/)
    expect(store).toMatch(/PUBLIC_PATH_LOCALE \?\? locale/)
    expect(store).toMatch(/applyActiveLocale\(useLocaleStore\.getState\(\)\.locale\)/)
    expect(store).toMatch(/useLocaleStore\.subscribe\(\(s\) => applyActiveLocale\(s\.locale\)\)/)
    // E l'applicazione diretta NON deve comparire fuori dalla definizione e
    // dalla sua unica chiamata interna.
    const dirette = store.match(/(?<!Active)applyLocale\(/g) ?? []
    expect(dirette.length).toBeLessThanOrEqual(2)
  })
})
