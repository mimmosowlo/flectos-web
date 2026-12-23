// Le due decisioni del service worker su messaggi e notifiche (FL-27, FL-65).
//
// `src/sw.ts` non è importabile in un test (registra listener su `self` e legge
// `__WB_MANIFEST` a tempo di import), quindi la logica sta in funzioni pure e qui
// si verifica il confine: chi può comandare il worker, e cosa può diventare il
// corpo di una notifica.
import { describe, it, expect } from 'vitest'
import {
  testoNotificaPush,
  linguaSupportata,
  mittenteDellaStessaOrigine,
  NOTIFICATION_ICON,
  NOTIFICATION_BADGE,
} from '../swPolicy'

const MESSAGGI = { en: 'New message', it: 'Nuovo messaggio' }

describe('testoNotificaPush (FL-65)', () => {
  it('lingua supportata: usa il suo testo', () => {
    expect(testoNotificaPush('it', MESSAGGI, 'en')).toBe('Nuovo messaggio')
    expect(testoNotificaPush('en', MESSAGGI, 'en')).toBe('New message')
  })

  it('lingua sconosciuta: ripiega sulla predefinita', () => {
    expect(testoNotificaPush('fr', MESSAGGI, 'en')).toBe('New message')
  })

  it('chiavi del PROTOTIPO: non vengono lette (il bug era `messaggi[lingua]`)', () => {
    // Con `messaggi['constructor']` il `??` non scattava — la funzione è truthy — e
    // il corpo della notifica diventava il testo della funzione stessa.
    expect(testoNotificaPush('constructor', MESSAGGI, 'en')).toBe('New message')
    expect(testoNotificaPush('__proto__', MESSAGGI, 'en')).toBe('New message')
    expect(testoNotificaPush('toString', MESSAGGI, 'en')).toBe('New message')
  })

  it('valori non stringa: predefinita, senza lanciare', () => {
    expect(testoNotificaPush(undefined, MESSAGGI, 'en')).toBe('New message')
    expect(testoNotificaPush(42, MESSAGGI, 'en')).toBe('New message')
    expect(testoNotificaPush(null, MESSAGGI, 'en')).toBe('New message')
  })
})

describe('linguaSupportata (FL-65)', () => {
  it('accetta solo le lingue con un testo, e non le chiavi del prototipo', () => {
    expect(linguaSupportata('it', MESSAGGI)).toBe(true)
    expect(linguaSupportata('fr', MESSAGGI)).toBe(false)
    expect(linguaSupportata('constructor', MESSAGGI)).toBe(false)
    expect(linguaSupportata({}, MESSAGGI)).toBe(false)
  })
})

describe('mittenteDellaStessaOrigine (FL-27)', () => {
  const ORIGINE = 'https://flectos.com'

  it('una pagina della nostra origine può comandare il worker', () => {
    expect(mittenteDellaStessaOrigine('https://flectos.com/chat', ORIGINE)).toBe(true)
    expect(mittenteDellaStessaOrigine('https://flectos.com', ORIGINE)).toBe(true)
  })

  it('origine diversa: no', () => {
    expect(mittenteDellaStessaOrigine('https://evil.example/x', ORIGINE)).toBe(false)
    // Sottodominio diverso: è un'origine diversa, e non deve bastare.
    expect(mittenteDellaStessaOrigine('https://a.flectos.com/x', ORIGINE)).toBe(false)
    // Schema diverso sulla stessa host: origine diversa.
    expect(mittenteDellaStessaOrigine('http://flectos.com/x', ORIGINE)).toBe(false)
  })

  it('sorgente assente o illeggibile: non si agisce', () => {
    expect(mittenteDellaStessaOrigine(null, ORIGINE)).toBe(false)
    expect(mittenteDellaStessaOrigine(undefined, ORIGINE)).toBe(false)
    expect(mittenteDellaStessaOrigine('non-un-url', ORIGINE)).toBe(false)
    expect(mittenteDellaStessaOrigine('https://flectos.com/x', '')).toBe(false)
  })
})

describe('icone notifica condivise', () => {
  it('usa icona a colori per icon e badge monocromatico dedicato per badge', () => {
    expect(NOTIFICATION_ICON).toBe('/icons/icon-192.png')
    expect(NOTIFICATION_BADGE).toBe('/icons/badge-96.png')
    expect(NOTIFICATION_BADGE).not.toBe(NOTIFICATION_ICON)
  })
})
