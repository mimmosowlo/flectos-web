// F-39: l'invariant che tiene a bada GHSA-wrjc-x8rr-h8h6 / CVE-2025-68470
// (open redirect di React Router 6.x) è che OGNI destinazione di navigazione
// sia una stringa letterale — mai qualcosa che arrivi da un URL, da un evento
// Nostr o da un input. Fino all'audit del 07/09 era «verificato a mano» e
// custodito da un commento in App.tsx, che ammetteva: «quel presupposto si può
// rompere in silenzio». Questo test è ciò che lo rompe ad alta voce.
//
// Stesso schema di chiaviServizio.test.ts: si legge il sorgente come testo,
// perché la proprietà da controllare è sintattica, non runtime.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = 'src'

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === '__tests__') continue // questo test non vale per se stesso
      out.push(...tsFiles(p))
    } else if (/\.(tsx?|ts)$/.test(name)) {
      out.push(p)
    }
  }
  return out
}

/** `to="..."` o `to={'...'}` con stringa letterale → ok. Tutto il resto → no.
 * Perimetro: SOLO le destinazioni di React Router (`<Link to>` e `navigate()`),
 * che è dove vivono GHSA-wrjc-x8rr-h8h6 e CVE-2025-68470. Gli `<a href>`
 * esterni (profile, media, link OSM) sono un perimetro diverso: lì la difesa
 * è la validazione di safeMediaUrl/parsed.url & co., non la literalità. */
const TO_DYNAMIC = /to=\{\s*[^'"}]/
/** navigate('...') e navigate(cond ? 'a' : 'b') ok; navigate(var) no. */
const NAVIGATE_DYNAMIC = /navigate\(\s*[^'"`)]/
const TERNARIO_DI_LETTERALI = /\w+\s*\?\s*'[^']*'\s*:\s*'[^']*'/

describe('le destinazioni di navigazione sono tutte stringhe letterali', () => {
  const files = tsFiles(SRC)

  it('ci sono file da controllare', () => {
    expect(files.length).toBeGreaterThan(50)
  })

  it('nessun to=/href=/navigate() dinamico nel sorgente', () => {
    const violazioni: string[] = []
    for (const f of files) {
      const testo = readFileSync(f, 'utf8')
      const righe = testo.split('\n')
      righe.forEach((riga, i) => {
        // Le righe con template literal SENZA interpolazione restano letterali,
        // e un ternario fra due letterali è ancora una scelta fra letterali.
        const senzaInterpolazione = riga
          .replace(/`[^`]*`/g, '""')
          .replace(TERNARIO_DI_LETTERALI, "'x'")
        if (TO_DYNAMIC.test(senzaInterpolazione) || NAVIGATE_DYNAMIC.test(senzaInterpolazione)) {
          violazioni.push(`${f}:${i + 1}: ${riga.trim().slice(0, 90)}`)
        }
      })
    }
    expect(violazioni.join('\n')).toBe('')
  })
})
