// FL-33: la regola che decide quando un link di condivisione può contattare un
// host senza chiedere niente.
//
// Il parametro `srv=` di un link `/s/<sha>?k=…&srv=…` è scelto da chi manda il
// link: aprendo, il browser del destinatario contatta quell'host e gli dice il suo
// IP. La regola è quella degli avatar remoti (`showExternalAvatars`, default
// OFF): verso un host che l'utente non ha scelto si chiede; verso il proprio no.
//
// La parte che deve restare vera è il confine fra "mio" e "di un terzo", ed è
// pura: si prova senza DOM e senza rete.
import { describe, it, expect } from 'vitest'
import { hostDi, origineDi, serveConsenso } from '../shareHost'

const APP = 'https://flectos.com'
const MIO = 'https://flectos.com/blossom'
const TERZO = 'https://blossom.estraneo.example'
const CONFIGURATO = 'https://mio-server.example/blossom'

describe('origineDi', () => {
  it('accetta solo https e normalizza', () => {
    expect(origineDi('https://Esempio.Example/x')).toBe('https://esempio.example')
    expect(origineDi('https://esempio.example:443/x')).toBe('https://esempio.example')
    // http in chiaro: non si contatta affatto, quindi non ha un'origine valida.
    expect(origineDi('http://esempio.example/x')).toBeNull()
    expect(origineDi('non-un-url')).toBeNull()
    expect(origineDi('javascript:alert(1)')).toBeNull()
  })
})

describe('hostDi', () => {
  it('mostra l\'host nudo, senza schema ne\' percorso', () => {
    expect(hostDi('https://Blossom.Estraneo.Example/percorso?x=1')).toBe('blossom.estraneo.example')
    expect(hostDi('non-un-url')).toBe('')
  })
})

describe('serveConsenso', () => {
  it('verso il PROPRIO origin non serve: non c\'è nessun terzo', () => {
    expect(serveConsenso(MIO, null, APP)).toBe(false)
    expect(serveConsenso(APP, null, APP)).toBe(false)
  })

  it('verso il server CONFIGURATO dall\'utente non serve: l\'ha scelto lui', () => {
    expect(serveConsenso(CONFIGURATO, CONFIGURATO, APP)).toBe(false)
    // Anche con un percorso diverso: conta l'origin.
    expect(serveConsenso('https://mio-server.example/altro', CONFIGURATO, APP)).toBe(false)
  })

  it('verso un host TERZO serve, ed è il caso del finding', () => {
    expect(serveConsenso(TERZO, CONFIGURATO, APP)).toBe(true)
    expect(serveConsenso(TERZO, null, APP)).toBe(true)
  })

  it('un link non interpretabile chiede il consenso: fail-closed', () => {
    expect(serveConsenso('http://in-chiaro.example', CONFIGURATO, APP)).toBe(true)
    expect(serveConsenso('', CONFIGURATO, APP)).toBe(true)
    expect(serveConsenso('javascript:alert(1)', CONFIGURATO, APP)).toBe(true)
  })

  it('un server configurato non interpretabile non rende "noto" nessun altro host', () => {
    // Se la configurazione è sporca non si deve concludere "allora è mio": si
    // ricade sul confronto con l'app, e il terzo resta terzo.
    expect(serveConsenso(TERZO, 'configurazione-sporca', APP)).toBe(true)
    expect(serveConsenso(MIO, 'configurazione-sporca', APP)).toBe(false)
  })

  it('il confronto e\' per origin, non per stringa: la porta e il case non contano', () => {
    expect(serveConsenso('https://MIO-SERVER.example/blossom', CONFIGURATO, APP)).toBe(false)
    expect(serveConsenso('https://mio-server.example:443/x', CONFIGURATO, APP)).toBe(false)
    // Porta diversa = host diverso: si chiede.
    expect(serveConsenso('https://mio-server.example:8443/x', CONFIGURATO, APP)).toBe(true)
  })
})
