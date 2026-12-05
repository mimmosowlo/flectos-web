// Handshake WebSocket verso un relay scelto da un utente (kind:10050), cioè
// verso un host non fidato. Due regole (audit 2026-12-05, W-SEC-2):
//
// - niente redirect: la guardia SSRF ha controllato QUESTO URL, e un 30x
//   porterebbe la richiesta altrove senza nuovo controllo;
// - un tetto di tempo anche sull'handshake: prima esisteva solo dopo, sulla
//   socket già aperta, e un host che non rispondeva teneva appesa la richiesta.

/** Apre la WebSocket o restituisce null (rifiuto, redirect, timeout). */
export async function apriWebSocketRelay(httpUrl: string, timeoutMs: number): Promise<WebSocket | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const scaduto = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) })
  try {
    const resp = await Promise.race([
      fetch(httpUrl, { headers: { Upgrade: 'websocket' }, redirect: 'manual' }),
      scaduto,
    ])
    if (!resp) return null
    const ws = resp.webSocket
    if (!ws) {
      await resp.body?.cancel().catch(() => {})
      return null
    }
    return ws
  } catch {
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
