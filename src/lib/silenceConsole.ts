// SEC-10: in produzione silenzia console.debug/log per non leakare in DevTools
// pubkey, URL relay, challenge NIP-42 e stato interno. Mantenuti console.warn
// e console.error: servono diagnosi quando un utente segnala un bug.
//
// Modulo separato importato come PRIMO statement in main.tsx: garantisce
// che il patch sia attivo prima che gli import successivi (vendor inclusi)
// eseguano eventuale codice top-level di logging.
if (import.meta.env.PROD) {
  const noop = () => {}
  console.debug = noop
  console.log = noop
}
