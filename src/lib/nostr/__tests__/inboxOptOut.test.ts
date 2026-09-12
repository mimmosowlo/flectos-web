// Spegnere l'inbox deve SPEGNERLA.
//
// L'inbox è un relay dell'operatore che custodisce i gift wrap dell'utente. Chi
// decide di non riceverli lì sta facendo una scelta di privacy, e fino al
// 2026-09-12 quella scelta non sopravviveva a un reload: `reconcileInboxMembership`
// gira a ogni avvio e a ogni apertura delle impostazioni, vedeva l'entitlement
// attivo e rimetteva dentro l'inbox — ripubblicando pure il kind:10050, così i
// mittenti riprendevano a recapitare lì. Sul web non c'era nemmeno un comando per
// spegnerla; su Android lo switch c'era e tornava indietro da solo.
//
// L'invariante: un entitlement attivo dice che l'utente PUÒ usare l'inbox, non che
// la VUOLE. La volontà sta solo in `inboxOptOut`, e vince.

import { describe, it, expect, beforeEach, vi } from 'vitest'

const PUBKEY = 'a'.repeat(64)

vi.mock('../entitlementClient', () => ({
  getEntitlementStatus: vi.fn(async () => ({ active: true, tier: 'inbox_1y' })),
}))
// La pubblicazione del kind:10050 richiede un signer: qui interessa solo SE viene
// chiamata, non cosa firma.
const pubblicazioni: boolean[] = []
vi.mock('../nip51Mute', () => ({ signEventAny: vi.fn(async (t: unknown) => t) }))

describe('reconcileInboxMembership rispetta lo spegnimento', () => {
  beforeEach(async () => {
    pubblicazioni.length = 0
    const { useSettingsStore } = await import('../../../store/settingsStore')
    useSettingsStore.setState({
      inboxHost: 'wss://inbox.flectos.com',
      dmRelayExtras: [],
      inboxOptOut: {},
    })
  })

  it('senza opt-out, un entitlement attivo aggiunge l\'inbox', async () => {
    const { useSettingsStore } = await import('../../../store/settingsStore')
    const { reconcileInboxMembership, inboxRelayUrl } = await import('../inbox')

    const esito = await reconcileInboxMembership(PUBKEY, 'nsec')

    expect(esito.stato?.active).toBe(true)
    expect(useSettingsStore.getState().dmRelayExtras).toContain(inboxRelayUrl(PUBKEY))
  })

  it('con opt-out, NON la riaggiunge nemmeno con entitlement attivo', async () => {
    const { useSettingsStore } = await import('../../../store/settingsStore')
    const { reconcileInboxMembership, inboxRelayUrl } = await import('../inbox')

    useSettingsStore.getState().setInboxOptOut(PUBKEY, true)
    await reconcileInboxMembership(PUBKEY, 'nsec')

    expect(useSettingsStore.getState().dmRelayExtras).not.toContain(inboxRelayUrl(PUBKEY))
  })

  it('con opt-out, la TOGLIE se era rimasta dentro', async () => {
    // Caso concreto: l'utente spegne su un device, e su un altro l'inbox è
    // ancora nei dmRelayExtras locali. La riconciliazione deve allinearlo, non
    // lasciarlo a ricevere.
    const { useSettingsStore } = await import('../../../store/settingsStore')
    const { reconcileInboxMembership, inboxRelayUrl } = await import('../inbox')

    useSettingsStore.getState().addDmRelayExtra(inboxRelayUrl(PUBKEY))
    useSettingsStore.getState().setInboxOptOut(PUBKEY, true)
    await reconcileInboxMembership(PUBKEY, 'nsec')

    expect(useSettingsStore.getState().dmRelayExtras).not.toContain(inboxRelayUrl(PUBKEY))
  })

  it("l'opt-out è per identità, non globale", async () => {
    // dmRelayExtras è globale, e lo era per sbaglio: ci restavano gli inbox di
    // altre pubkey, che finivano nel kind:10050 collegando le identità fra loro.
    // Questo campo non deve ripetere l'errore.
    const ALTRA = 'b'.repeat(64)
    const { useSettingsStore } = await import('../../../store/settingsStore')
    const { reconcileInboxMembership, inboxRelayUrl } = await import('../inbox')

    useSettingsStore.getState().setInboxOptOut(ALTRA, true)
    await reconcileInboxMembership(PUBKEY, 'nsec')

    expect(useSettingsStore.getState().dmRelayExtras).toContain(inboxRelayUrl(PUBKEY))
  })

  it('senza inboxHost dice che è una configurazione locale, non un guasto di rete', async () => {
    // Le due cause del giallo sono opposte: qui riprovare non aiuta MAI, e la
    // UI deve poterlo dire invece di mostrare lo stesso messaggio del caso rete.
    const { useSettingsStore } = await import('../../../store/settingsStore')
    const { reconcileInboxMembership } = await import('../inbox')

    useSettingsStore.setState({ inboxHost: '' })
    const esito = await reconcileInboxMembership(PUBKEY, 'nsec')

    expect(esito.stato).toBeNull()
    expect(esito.motivo).toBe('host-mancante')
  })
})
