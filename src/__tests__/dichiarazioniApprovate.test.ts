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

interface Voce {
  it: string
  en: string
  /**
   * L'approvazione è PER VOCE: il titolare legge una voce alla volta. E la data
   * dice QUANDO, non CHI: chi approva ha scelto di non essere nominato in un file
   * di repository, quindi il test non pretende un nome — pretende una data,
   * perché un'approvazione senza data non dice a quali parole si riferisce.
   */
  stato: 'in-attesa' | 'approvata'
  approvatoIl: string | null
}
interface Documento {
  _nota: string
  testi: Record<string, Voce>
}

const radice = fileURLToPath(new URL('../..', import.meta.url))
const doc = JSON.parse(readFileSync(`${radice}docs/dichiarazioni-approvate.json`, 'utf8')) as Documento

const diz = (locale: 'it' | 'en') => dictionaries[locale] as unknown as Record<string, unknown>

/**
 * Le OTTO dichiarazioni, nell'ordine in cui la pagina le disegna.
 *
 * Titolo e introduzione della sezione non sono qui: sono testo di interfaccia
 * (li copre `limitiPrivacy`), non cose che il registro chiede di dichiarare.
 */
const ATTESE = [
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

  it('ogni voce dice in che stato è, e non lo dice a metà', () => {
    // «in-attesa» è uno stato legittimo: è quello delle voci che il titolare non
    // ha ancora letto. Ciò che il test non ammette è un'approvazione senza data,
    // uno stato sconosciuto, o una voce che dice «in attesa» e porta una data.
    const incoerenti: string[] = []
    for (const [chiave, voce] of Object.entries(doc.testi)) {
      if (!['in-attesa', 'approvata'].includes(voce.stato)) {
        incoerenti.push(`${chiave}: stato sconosciuto «${voce.stato}»`)
        continue
      }
      if (voce.stato === 'approvata') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(voce.approvatoIl ?? '')) {
          incoerenti.push(`${chiave}: approvata ma senza data (la data è ciò che dice a quali parole si riferisce)`)
        }
      } else if (voce.approvatoIl !== null) {
        incoerenti.push(`${chiave}: in attesa ma con una data`)
      }
    }
    expect(incoerenti, 'lo stato di una voce non concorda con i suoi campi').toEqual([])
  })

  it('il documento dice che la data non è un nome, e perché', () => {
    // La scelta di non essere nominati è del titolare: il documento la registra,
    // così nessuno «sistema» il file aggiungendo un nome che non è stato chiesto.
    expect(doc._nota).toMatch(/La data dice QUANDO, non CHI/)
    expect(Object.keys(doc.testi).some((k) => /approvatoDa/.test(k))).toBe(false)
    expect(JSON.stringify(doc)).not.toContain('approvatoDa')
  })

  it('il documento spiega a cosa serve e cosa non garantisce', () => {
    // La nota è la parte che evita di leggere questo file come una firma
    // digitale: dice che il test lega le parole, non le persone.
    expect(doc._nota.length).toBeGreaterThan(200)
    expect(doc._nota).toContain('dichiarazioniApprovate.test.ts')
    expect(doc._nota).toMatch(/non che il documento sia stato approvato/)
    expect(doc._nota).toMatch(/PER VOCE/)
  })
})
