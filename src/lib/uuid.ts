// UUID v4 robusto cross-browser. `crypto.randomUUID` richiede un secure context
// ED è assente su Safari < 15.4 e su vari browser in-app/WebView: chiamarlo lì
// LANCIA ("crypto.randomUUID is not a function"), rompendo creazione gruppi,
// upload Drive, indicizzazione allegati e messaggi di gruppo su quei browser.
// `crypto.getRandomValues` è invece universale (e l'app lo richiede comunque per
// l'E2EE via WebCrypto), quindi il fallback è sempre disponibile.

export function randomUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // Fallback UUID v4 da 16 byte casuali (versione 4 + variante RFC 4122).
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h: string[] = []
  for (let i = 0; i < 16; i++) h.push(b[i].toString(16).padStart(2, '0'))
  return `${h[0]}${h[1]}${h[2]}${h[3]}-${h[4]}${h[5]}-${h[6]}${h[7]}-${h[8]}${h[9]}-${h[10]}${h[11]}${h[12]}${h[13]}${h[14]}${h[15]}`
}
