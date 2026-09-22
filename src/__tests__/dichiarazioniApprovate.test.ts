// Le dichiarazioni sui limiti: ciò che sta in pagina è ciò che è stato approvato.
//
// FL-14, FL-39, FL-55, FL-57, FL-58, FL-71, FL-72, FL-74. Le otto voci sono
// scritte nella pagina privacy (`privacy.limits.*`, commit `64ee838`), ma la
// parola finale sui testi è del titolare: finché non la dice, il registro le
// tiene «in attesa» e non le conta come dichiarate. Questo test costruisce il
// legame che rende quell'attesa una cosa verificabile invece di una promessa.
//
// `docs/dichiarazioni-approvate.json` contiene LE PAROLE, in italiano e in
// inglese: non è una copia di comodo dei dizionari, è il documento che si
// approva. Il test pretende che i dizionari dicano esattamente quello, chiave per
// chiave e lingua per lingua. Se qualcuno cambia una parola in pagina senza
// cambiarla nel documento, è rosso — e il rosso dice quale chiave e quale lingua.
//
// Il limite è dichiarato e non nascosto: chi può scrivere può anche aggiornare il
// documento, quindi questo test garantisce che *le parole in pagina sono quelle
// del documento*, non che il documento l'abbia approvato qualcuno in particolare.
// Per questo l'approvazione è un impegno scritto (`stato`, `approvatoDa`,
// `approvatoIl`) e non un lucchetto: cambiare i testi senza rimettere
// «in-attesa» deve vedersi nel diff, e nient'altro può imporlo.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dictionaries } from '../i18n/locales'

interface Documento {
  _nota: string
  stato: 'in-attesa' | 'approvata'
  approvatoDa: string | null
  approvatoIl: string | null
  testi: Record<string, { it: string; en: string }>
}

const radice = fileURLToPath(new URL('../..', import.meta.url))
const doc = JSON.parse(readFileSync(`${radice}docs/dichiarazioni-approvate.json`, 'utf8')) as Documento

const diz = (locale: 'it' | 'en') => dictionaries[locale] as unknown as Record<string, unknown>

/** Le chiavi della sezione, nell'ordine in cui la pagina le disegna. */
const ATTESE = [
  'privacy.limits.title',
  'privacy.limits.lead',
  'privacy.limits.fs',
  'privacy.limits.stun',
  'privacy.limits.notifiche',
  'privacy.limits.grafo',
  'privacy.limits.cache',
  'privacy.limits.push',
  'privacy.limits.inbox',
  'privacy.limits.esterni',
]

describe('le parole approvate e le parole in pagina sono le stesse', () => {
  it('il documento copre tutta la sezione, e nient’altro', () => {
    expect(Object.keys(doc.testi).sort()).toEqual([...ATTESE].sort())
  })

  it('ogni voce combacia con i dizionari, in entrambe le lingue', () => {
    const divergenze: string[] = []
    for (const chiave of ATTESE) {
      for (const lingua of ['it', 'en'] as const) {
        const inPagina = diz(lingua)[chiave]
        const approvata = doc.testi[chiave]?.[lingua]
        if (typeof inPagina !== 'string' || inPagina !== approvata) {
          divergenze.push(`${chiave} (${lingua})`)
        }
      }
    }
    expect(
      divergenze,
      'testo cambiato in pagina senza aggiornare docs/dichiarazioni-approvate.json: ' +
        'le parole in pagina non sono più quelle del documento (e, se il documento era approvato, ' +
        'l’approvazione valeva su altre parole)',
    ).toEqual([])
  })

  it('il documento dice in che stato è, e non lo dice a metà', () => {
    // «in-attesa» è uno stato legittimo: è quello di adesso, e il registro lo
    // riporta. Ciò che il test non ammette è un'approvazione senza nome e data —
    // un'approvazione anonima non è un'approvazione — o uno stato sconosciuto.
    expect(['in-attesa', 'approvata']).toContain(doc.stato)
    if (doc.stato === 'approvata') {
      expect(doc.approvatoDa ?? '', 'approvata ma senza nome').not.toBe('')
      expect(doc.approvatoIl ?? '', 'approvata ma senza data').toMatch(/^\d{4}-\d{2}-\d{2}$/)
    } else {
      expect(doc.approvatoDa, 'in attesa ma con un nome: lo stato e il resto non concordano').toBeNull()
      expect(doc.approvatoIl, 'in attesa ma con una data: lo stato e il resto non concordano').toBeNull()
    }
  })

  it('il documento spiega a cosa serve e cosa non garantisce', () => {
    // La nota è la parte che evita di leggere questo file come una firma
    // digitale: dice che il test lega le parole, non le persone.
    expect(doc._nota.length).toBeGreaterThan(200)
    expect(doc._nota).toContain('dichiarazioniApprovate.test.ts')
    expect(doc._nota).toMatch(/non che il documento sia stato approvato/)
  })
})
