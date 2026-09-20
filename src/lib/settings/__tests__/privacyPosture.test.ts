// La riga di postura e le marcature delle righe devono venire dalla STESSA
// funzione: se divergono, la schermata che serve a rispondere «sono esposto?»
// risponde male. Vedi lib/settings/privacyPosture.ts.
import { describe, it, expect } from 'vitest'
import { listExposures, postureSummary, isThirdPartyUpload, type ExposureInput } from '../privacyPosture'

const ORIGIN = 'https://flectos.com'

/** Configurazione più chiusa possibile: nessuna esposizione. */
const chiuso: ExposureInput = {
  showExternalAvatars: false,
  relayDiscovery: false,
  showConversationPreview: false,
  notificationsEnabled: true,
  notificationPreview: false,
  pushAllAccounts: false,
  remoteLogin: false,
  encryptAtRestRemote: true,
  atRestDegradato: false,
  uploadServer: `${ORIGIN}/blossom`,
  ownOrigin: ORIGIN,
  callsEnabled: true,
  callsAllowFrom: 'contacts',
  callsForceRelay: false,
  callsRelayStrangers: true,
  callsRelayAvailable: true,
}

const ids = (s: ExposureInput) => listExposures(s).map((e) => e.id).sort()

describe('nessuna esposizione', () => {
  it('la configurazione chiusa non segnala nulla', () => {
    expect(listExposures(chiuso)).toEqual([])
    expect(postureSummary([], 'it')).toBe('')
  })

  it('i default di fabbrica delle chiamate non espongono', () => {
    // callsEnabled false: né lo squillo né l'indirizzo sono in gioco.
    expect(ids({ ...chiuso, callsEnabled: false, callsAllowFrom: 'everyone', callsRelayStrangers: false })).toEqual([])
  })
})

describe('privacy', () => {
  it('avatar esterni, discovery e anteprima in elenco', () => {
    expect(ids({ ...chiuso, showExternalAvatars: true })).toEqual(['avatar-esterni'])
    expect(ids({ ...chiuso, relayDiscovery: true })).toEqual(['relay-discovery'])
    expect(ids({ ...chiuso, showConversationPreview: true })).toEqual(['anteprima-elenco'])
  })
})

describe('rete', () => {
  it('anteprima e multi-identità contano solo a notifiche accese', () => {
    const acceso = { ...chiuso, notificationPreview: true, pushAllAccounts: true }
    expect(ids(acceso)).toEqual(['notifica-testo', 'push-multi'])
    // Da spente non esiste nessuna notifica su cui comparire.
    expect(ids({ ...acceso, notificationsEnabled: false })).toEqual([])
  })
})

describe('cifratura at-rest', () => {
  it('spenta con signer esterno espone i dati locali', () => {
    expect(ids({ ...chiuso, remoteLogin: true, encryptAtRestRemote: false })).toEqual(['at-rest-spento'])
  })

  it('con chiave locale non è un\'opzione: nulla da segnalare', () => {
    // Con nsec/generated la cifratura at-rest è sempre attiva e l'interruttore
    // non esiste nemmeno: contarla sarebbe un allarme che l'utente non può
    // spegnere.
    expect(ids({ ...chiuso, remoteLogin: false, encryptAtRestRemote: false })).toEqual([])
  })
})

describe('spazio', () => {
  it('il server media di terzi espone, il proprio no', () => {
    expect(ids({ ...chiuso, uploadServer: 'https://nostr.build/api/v2/upload/files' })).toEqual(['media-terzi'])
    expect(ids({ ...chiuso, uploadServer: `${ORIGIN}/blossom` })).toEqual([])
  })

  it('un URL non interpretabile non viene dichiarato di terzi', () => {
    // Meglio non segnalare che segnalare a caso: un falso positivo qui insegna
    // all'utente a ignorare l'avviso.
    expect(isThirdPartyUpload('non-un-url', ORIGIN)).toBe(false)
    expect(isThirdPartyUpload('', ORIGIN)).toBe(false)
  })
})

describe('chiamate', () => {
  it('"chiunque può chiamarti" espone', () => {
    expect(ids({ ...chiuso, callsAllowFrom: 'everyone' })).toEqual(['chiamate-chiunque'])
  })

  it('l\'indirizzo è scoperto solo senza NESSUNA delle due protezioni', () => {
    expect(ids({ ...chiuso, callsRelayStrangers: false })).toEqual(['chiamate-ip'])
    // "sempre relay" comprende gli sconosciuti: basta uno dei due.
    expect(ids({ ...chiuso, callsRelayStrangers: false, callsForceRelay: true })).toEqual([])
    expect(ids({ ...chiuso, callsRelayStrangers: true, callsForceRelay: false })).toEqual([])
  })

  it('senza un relay disponibile l\'indirizzo è scoperto anche con le protezioni accese', () => {
    // È il caso di chi non ha il piano: i due interruttori restano accesi ma non
    // hanno niente da applicare, e la chiamata parte in diretta.
    expect(ids({ ...chiuso, callsRelayAvailable: false })).toEqual(['chiamate-ip'])
    expect(ids({ ...chiuso, callsRelayAvailable: false, callsForceRelay: true })).toEqual(['chiamate-ip'])
  })

  it('finché non si sa se un relay esiste, non si inventa un\'esposizione', () => {
    // Un marcatore che compare e poi sparisce da solo è un marcatore che si
    // impara a ignorare.
    expect(ids({ ...chiuso, callsRelayAvailable: null })).toEqual([])
  })

  it('a chiamate spente nulla delle chiamate viene contato', () => {
    expect(ids({ ...chiuso, callsEnabled: false, callsAllowFrom: 'everyone', callsRelayStrangers: false })).toEqual([])
  })
})

describe('riepilogo testuale', () => {
  it('una sola esposizione è al singolare', () => {
    expect(postureSummary(listExposures({ ...chiuso, relayDiscovery: true }), 'it'))
      .toBe('1 impostazione ti espone, in Privacy.')
  })

  it('più tab vengono elencate con la congiunzione', () => {
    const s = { ...chiuso, showExternalAvatars: true, notificationPreview: true, callsAllowFrom: 'everyone' as const }
    expect(postureSummary(listExposures(s), 'it'))
      .toBe('3 impostazioni ti espongono, in Privacy, Chiamate e Rete.')
  })

  it('il numero del riepilogo coincide sempre con le righe marcate', () => {
    // È l'invariante che tiene insieme la riga di postura e i marcatori: se un
    // giorno divergessero, la schermata mentirebbe proprio dove non deve.
    const s = { ...chiuso, showExternalAvatars: true, relayDiscovery: true, pushAllAccounts: true }
    const lista = listExposures(s)
    expect(postureSummary(lista, 'it').startsWith(`${lista.length} impostazioni`)).toBe(true)
  })
})

// F-21: la cifratura at-rest fallisce in chiaro in silenzio. L'unica traccia
// era un console.warn, quindi chi aveva ACCESO l'opzione restava convinto di
// essere protetto per tutta la sessione.
describe('at-rest degradato', () => {
  const remoto = { ...chiuso, remoteLogin: true, encryptAtRestRemote: true }

  it('segnala il degrado a runtime anche con l\'opzione accesa', () => {
    expect(ids({ ...remoto, atRestDegradato: true })).toEqual(['at-rest-degradato'])
  })

  it('non segnala nulla quando la cifratura è davvero attiva', () => {
    expect(ids({ ...remoto, atRestDegradato: false })).toEqual([])
  })

  it('con l\'opzione spenta vince `at-rest-spento`: una voce sola, non due', () => {
    const spento = { ...remoto, encryptAtRestRemote: false, atRestDegradato: true }
    expect(ids(spento)).toEqual(['at-rest-spento'])
  })

  it('con login locale non riguarda nessuno dei due casi', () => {
    expect(ids({ ...chiuso, remoteLogin: false, atRestDegradato: true })).toEqual([])
  })
})
