// Handshake WebSocket verso un relay scelto da un utente (kind:10050), cioè
// verso un host non fidato. Due regole (audit 2026-12-05, W-SEC-2):
//
// - niente redirect: la guardia SSRF ha controllato QUESTO URL, e un 30x
//   porterebbe la richiesta altrove senza nuovo controllo;
// - un tetto di tempo anche sull'handshake: prima esisteva solo dopo, sulla
//   socket già aperta, e un host che non rispondeva teneva appesa la richiesta.

/** Apre la WebSocket o restituisce null (rifiuto, redirect, timeout). */
export async function apriWebSocketRelay(httpUrl: string, timeoutMs: number): Promise<WebSocket | null> {
  // AbortController e non Promise.race: con la sola corsa, a tempo scaduto la
  // fetch restava viva e, se poi rispondeva, la WebSocket aperta non la chiudeva
  // nessuno.
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const resp = await fetch(httpUrl, { headers: { Upgrade: 'websocket' }, redirect: 'manual', signal: ac.signal })
    const ws = resp.webSocket
    if (!ws) {
      await resp.body?.cancel().catch(() => {})
      return null
    }
    return ws
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
