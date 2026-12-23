// Configurazione del supporto al progetto (donazioni in sats).
//
// L'indirizzo Lightning è servito dal backend (phoenixd) via LNURL-pay:
//   functions/.well-known/lnurlp/[name].ts + functions/api/lnurlp/*
// La local-part qui DEVE combaciare con DONATION_LN_NAME lato Functions
// (default: "donazioni").
export const DONATION_LN_ADDRESS = 'donazioni@flectos.com'

// npub dell'account di servizio Flectos: destinatario degli zap Nostr (NIP-57).
// È lo stesso account che firma le zap receipt (kind:9735) e che deve avere
// lud16 = DONATION_LN_ADDRESS nel proprio profilo kind:0.
//
// Verificato dal titolare (2026-08-26): e' l'npub reale del servizio. Se un
// domani venisse svuotato, la sezione "zap da un client Nostr" nel modale non
// viene mostrata e il pagamento via Lightning Address continua a funzionare.
export const FLECTOS_SERVICE_NPUB = 'npub192jvran3a7vvsvmzlschugz75hrnup6hhxg503llwaathnaw3w4qrmz4st'

// Importi preimpostati (in sats) mostrati come chip nel modale. 21k è un
// riferimento affettuoso della cultura Nostr/Bitcoin. Personalizzabili.
export const DONATION_PRESETS_SAT = [1_000, 5_000, 21_000, 100_000] as const

// Limiti dell'importo personalizzato (in sats). Il tetto è allineato al backend
// (DONATION_MAX_MSAT in functions/lib/donations.ts). Il minimo qui è più alto
// del backend (1 sat) di proposito: importi da pochi sat spesso non sono
// instradabili / sotto la soglia inbound di phoenixd → pagamenti falliti.
export const DONATION_MIN_SAT = 21
export const DONATION_MAX_SAT = 1_000_000
