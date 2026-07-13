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
// TODO(pre-deploy): inserire l'npub reale del servizio. Se resta vuoto, la
// sezione "zap da un client Nostr" nel modale non viene mostrata (il pagamento
// via Lightning Address continua a funzionare comunque).
export const FLECTOS_SERVICE_NPUB = ''
