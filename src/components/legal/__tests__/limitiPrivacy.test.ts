// Le dichiarazioni sui limiti, nella pagina privacy (FL-14, FL-39, FL-55, FL-57,
// FL-58, FL-71, FL-72, FL-74).
//
// Perché un test su un testo. Queste otto voci sono l'unico posto in cui Flectos
// dice all'utente cosa NON protegge: un utente che crede alla forward secrecy
// (perché quasi tutte le app di messaggistica la hanno) prende decisioni sbagliate
// su cosa scrivere e su quanto proteggere la nsec. Un testo che sparisce — perché
// una pagina viene riordinata, o perché una chiave viene rinominata — non fa
// fallire niente: la pagina continua a disegnarsi, solo muta.
//
// Il test fissa tre cose:
//
//  1. le otto voci esistono in ENTRAMBE le lingue e non sono vuote (la parità
//     delle chiavi è già del compilatore, l'essere VIVE no);
//  2. la pagina le disegna davvero tutte — una chiave tradotta e mai usata è una
//     dichiarazione che nessuno legge;
//  3. le voci la cui formulazione dipende da un fix restano allineate al fix. La
//     cache decifrata (FL-39) è il caso di scuola: il testo è stato riscritto
//     quando Android ha iniziato a svuotarla al blocco, e non deve tornare a
//     raccontare il comportamento vecchio.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dictionaries } from '../../../i18n/locales'

const CHIAVI = [
  'privacy.limits.fs',
  'privacy.limits.stun',
  'privacy.limits.notifiche',
  'privacy.limits.grafo',
  'privacy.limits.cache',
  'privacy.limits.push',
  'privacy.limits.inbox',
  'privacy.limits.esterni',
  'privacy.limits.atrest',
  'privacy.limits.scoperta',
] as const

const pagina = readFileSync(
  fileURLToPath(new URL('../PrivacyPage.tsx', import.meta.url)),
  'utf8',
)

describe('le dichiarazioni sui limiti sono vive e in pagina', () => {
  it('le otto voci esistono in entrambe le lingue, non vuote', () => {
    for (const locale of ['en', 'it'] as const) {
      const diz = dictionaries[locale] as unknown as Record<string, unknown>
      for (const chiave of CHIAVI) {
        const valore = diz[chiave]
        expect(typeof valore, `${locale}: ${chiave} non è una stringa`).toBe('string')
        expect((valore as string).trim().length, `${locale}: ${chiave} è vuota`).toBeGreaterThan(40)
      }
      // E il titolo della sezione: senza, otto paragrafi appesi a un <ul>.
      expect(typeof diz['privacy.limits.title']).toBe('string')
      expect(typeof diz['privacy.limits.lead']).toBe('string')
    }
  })

  it('la pagina privacy disegna tutte le voci', () => {
    expect(pagina).toContain("t('privacy.limits.title')")
    expect(pagina).toContain("t('privacy.limits.lead')")
    for (const chiave of CHIAVI) {
      expect(pagina, `la pagina non disegna ${chiave}`).toContain(`k="${chiave}"`)
    }
  })

  it('ogni voce dice cosa l’utente può fare, quando c’è qualcosa da fare', () => {
    // Tre voci hanno un'azione, e ognuna ha la sua: la notifica si spegne dalle
    // impostazioni di sistema, i server ICE si cambiano da quelli delle chiamate,
    // l'inbox si disattiva. Una dichiarazione senza l'azione è mezza
    // dichiarazione: chi legge sa cosa rischia e non cosa farci.
    const AZIONI: Record<string, { it: RegExp; en: RegExp }> = {
      'privacy.limits.notifiche': {
        it: /disattiva le notifiche di Flectos dalle impostazioni di sistema/i,
        en: /turn off Flectos notifications in the system settings/i,
      },
      'privacy.limits.stun': {
        it: /puoi cambiare o rimuovere i server nella configurazione delle chiamate/i,
        en: /you can change or remove them in the call configuration/i,
      },
      'privacy.limits.inbox': {
        it: /puoi disattivare l’inbox/i,
        en: /you can turn the inbox off/i,
      },
    }
    const it = dictionaries.it as unknown as Record<string, string>
    const en = dictionaries.en as unknown as Record<string, string>
    for (const [chiave, atteso] of Object.entries(AZIONI)) {
      expect(it[chiave], `${chiave} non dice cosa fare`).toMatch(atteso.it)
      expect(en[chiave], `${chiave} non dice cosa fare`).toMatch(atteso.en)
    }
  })

  it('la voce sulla cache racconta il comportamento DOPO il fix di FL-39', () => {
    const it = dictionaries.it as unknown as Record<string, string>
    const en = dictionaries.en as unknown as Record<string, string>
    // Android svuota la cache al blocco: la frase deve dirlo.
    expect(it['privacy.limits.cache']).toMatch(/blocco dell’app/i)
    expect(en['privacy.limits.cache']).toMatch(/app lock/i)
    // E non deve più dire il contrario (era vero prima del fix).
    expect(it['privacy.limits.cache']).not.toMatch(/non li cancella da sola/i)
    expect(en['privacy.limits.cache']).not.toMatch(/does not clear them by itself/i)
    // Il web non scrive plaintext su disco: se qualcuno lo scrivesse, la
    // dichiarazione diventerebbe falsa e va riscritta insieme al codice.
    expect(it['privacy.limits.cache']).toMatch(/memoria della pagina/i)
    expect(en['privacy.limits.cache']).toMatch(/page’s memory/i)
  })
})
