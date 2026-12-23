// La card "File condiviso · cifrato E2E" presta la fiducia della nostra
// interfaccia a un URL che arriva da un peer. Questi test difendono l'unica
// cosa che rende quel prestito accettabile: che l'URL sia nostro.
import { describe, it, expect } from 'vitest'
import { parseShareMessage } from '../DriveShareCard'
import { t } from '../../../i18n'

const ORIGIN = 'https://flectos.com'
const HASH = 'a'.repeat(64)
const link = (origin: string) => `${origin}/#/s/${HASH}?k=abc`

describe('parseShareMessage', () => {
  it('riconosce un link di share del nostro dominio', () => {
    const r = parseShareMessage(`📎 relazione.pdf\n${link(ORIGIN)}`, ORIGIN)
    expect(r).not.toBeNull()
    expect(r?.url).toBe(link(ORIGIN))
    expect(r?.name).toBe('relazione.pdf')
  })

  it('RIFIUTA un link della stessa forma su un dominio altrui', () => {
    // Il vettore: la regex vincola scheme e percorso ma non l'host, quindi un
    // peer poteva far comparire la nostra card con dentro il suo dominio.
    expect(parseShareMessage(`📎 fattura.pdf\n${link('https://esca.example')}`, ORIGIN)).toBeNull()
  })

  it('RIFIUTA un sottodominio che somiglia al nostro', () => {
    expect(parseShareMessage(link('https://flectos.com.esca.example'), ORIGIN)).toBeNull()
  })

  it('RIFIUTA lo stesso host su scheme o porta diversi', () => {
    // `origin` comprende scheme, host e porta: un http:// verso di noi non è
    // il nostro origin, e su una pagina https non deve passare per tale.
    expect(parseShareMessage(link('http://flectos.com'), ORIGIN)).toBeNull()
    expect(parseShareMessage(link('https://flectos.com:8443'), ORIGIN)).toBeNull()
  })

  it('senza un origin di riferimento non si fida di nulla', () => {
    // Contesto senza `window` (test, SSR): meglio nessuna card che una card
    // non verificata.
    expect(parseShareMessage(link(ORIGIN), '')).toBeNull()
  })

  it('un messaggio senza link non produce nulla', () => {
    expect(parseShareMessage('ciao, come stai?', ORIGIN)).toBeNull()
  })

  it('senza la riga del nome usa un\'etichetta neutra', () => {
    // Si confronta con la CHIAVE e non con la frase: l'etichetta è tradotta, e
    // legare il test alla lingua lo farebbe passare o fallire a seconda di dove
    // gira. L'invariante è che il ripiego esista, ed è quello dichiarato.
    expect(parseShareMessage(link(ORIGIN), ORIGIN)?.name).toBe(t('chat.share.fallbackName'))
  })
})
