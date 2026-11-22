import { describe, expect, it } from 'vitest'
import {
  DEFAULT_INBOX_HOST,
  IS_STAGING_BUILD,
  PRODUCTION_INBOX_HOST,
  creaMerge,
  defaultInboxHost,
  inboxHostAmmesso,
} from '../settingsStore'

// P2: i binding D1/R2 separati non isolano il browser. Il default dell'inbox è
// un endpoint di produzione, quindi una build di staging che non passa
// `--mode staging` contatterebbe wss://inbox.flectos.com.
describe('isolamento staging del client', () => {
  it('in produzione il default resta l’inbox reale', () => {
    expect(defaultInboxHost(false)).toBe(PRODUCTION_INBOX_HOST)
    expect(PRODUCTION_INBOX_HOST).toBe('wss://inbox.flectos.com')
  })

  it('in staging il default è vuoto: nessuna connessione automatica', () => {
    expect(defaultInboxHost(true)).toBe('')
  })

  it('in staging rifiuta gli host di produzione, anche impostati a mano', () => {
    expect(inboxHostAmmesso('wss://inbox.flectos.com', true)).toBe(false)
    expect(inboxHostAmmesso('wss://inbox.flectos.com/', true)).toBe(false)
    expect(inboxHostAmmesso('wss://flectos.com', true)).toBe(false)
    expect(inboxHostAmmesso('wss://a.inbox.flectos.com', true)).toBe(false)
  })

  it('in staging accetta un relay di prova fuori dal dominio', () => {
    expect(inboxHostAmmesso('wss://127.0.0.1:4181', true)).toBe(true)
    expect(inboxHostAmmesso('wss://inbox.staging.example', true)).toBe(true)
  })

  it('in produzione accetta l’inbox reale e gli altri relay wss', () => {
    expect(inboxHostAmmesso('wss://inbox.flectos.com', false)).toBe(true)
    expect(inboxHostAmmesso('wss://relay.example', false)).toBe(true)
  })

  it('rifiuta sempre schemi non wss', () => {
    expect(inboxHostAmmesso('https://inbox.flectos.com', false)).toBe(false)
    expect(inboxHostAmmesso('ws://inbox.flectos.com', false)).toBe(false)
    expect(inboxHostAmmesso('http://127.0.0.1:4181', true)).toBe(false)
  })

  it('la suite gira senza flag: il default di questo processo è quello di produzione', () => {
    // Se questa asserzione cambia, significa che l'ambiente dei test ha il flag
    // di staging attivo: i test devono girare senza, per non mascherare regressioni.
    expect(DEFAULT_INBOX_HOST).toBe(PRODUCTION_INBOX_HOST)
  })

  it('la costante compilata e la funzione pura concordano', () => {
    // La costante usa una ternaria diretta sul flag (per essere piegata in
    // build), la funzione è la versione testabile. Se divergono, il default
    // della build non sarebbe più quello che i test descrivono.
    expect(DEFAULT_INBOX_HOST).toBe(defaultInboxHost(IS_STAGING_BUILD))
  })
})

// P2 — reidratazione: persist applica il valore salvato senza passare dai setter.
describe('merge della reidratazione', () => {
  const base = { inboxHost: DEFAULT_INBOX_HOST, altro: 1, attachmentRetentionDays: 360 }

  it('in staging un inbox di produzione persistito viene azzerato', () => {
    const merge = creaMerge(true)
    const stato = merge({ inboxHost: 'wss://inbox.flectos.com' }, base)
    expect(stato.inboxHost).toBe('')
  })

  it('in staging anche un sottodominio di produzione persistito viene azzerato', () => {
    expect(creaMerge(true)({ inboxHost: 'wss://a.inbox.flectos.com' }, base).inboxHost).toBe('')
  })

  it('in staging un relay di prova persistito resta', () => {
    expect(creaMerge(true)({ inboxHost: 'wss://127.0.0.1:4181' }, base).inboxHost).toBe('wss://127.0.0.1:4181')
  })

  it('la stringa vuota persistita resta vuota: è una scelta, non un errore', () => {
    expect(creaMerge(true)({ inboxHost: '' }, base).inboxHost).toBe('')
    expect(creaMerge(false)({ inboxHost: '' }, base).inboxHost).toBe('')
  })

  it('in produzione il valore persistito non viene riscritto', () => {
    expect(creaMerge(false)({ inboxHost: 'wss://inbox.flectos.com' }, base).inboxHost).toBe('wss://inbox.flectos.com')
    expect(creaMerge(false)({ inboxHost: 'wss://relay.example' }, base).inboxHost).toBe('wss://relay.example')
  })

  it('gli altri campi persistiti vengono uniti senza perdere i default', () => {
    const stato = creaMerge(true)({ attachmentRetentionDays: 7 }, base)
    expect(stato.attachmentRetentionDays).toBe(7)
    expect(stato.altro).toBe(1)
  })
})
