// FL-61: nessun PRNG prevedibile nei percorsi che servono l'unlinkability.
//
// Il jitter del push-tick e gli id di sottoscrizione esistono per non lasciare
// metadati correlabili a chi guarda i relay. Con `Math.random()` quella difesa
// era dichiarata e assente: il PRNG del motore JS (xorshift nello stato di V8) è
// ricostruibile da chi osserva abbastanza output, e un id di sottoscrizione
// prevedibile collega due sottoscrizioni allo stesso client.
//
// La proprietà da custodire è sintattica — "in questi file non si chiama
// `Math.random()`" — quindi si controlla il sorgente, come fanno
// `navigazioniLetterali.test.ts` e i guardiani sui blob della passkey.
//
// Il perimetro è deliberatamente stretto: `src/lib/nostr/profile.ts` usa
// `Math.random()` per il ritardo di un retry, che è un anti-thundering-herd e non
// un segreto. Vietarlo ovunque renderebbe il guardiano più rumoroso e meno
// credibile proprio dove conta.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** I percorsi in cui la casualità deve essere imprevedibile. */
const PERCORSI = ['functions/lib/push', 'functions/lib/relayQuery.ts']

/**
 * Toglie i commenti prima di cercare: i commenti di questo stesso fix CITANO
 * `Math.random()`, e senza questo passaggio il guardiano accuserebbe la propria
 * documentazione. Nota: lo strip dei commenti di riga tronca anche una riga che
 * contiene `//` dentro una stringa (un URL), quindi una chiamata messa DOPO un URL
 * sulla stessa riga sfuggirebbe — improbabile quanto un test che non serve.
 */
function senzaCommenti(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

function tsFiles(percorso: string, acc: string[] = []): string[] {
  const p = join(process.cwd(), percorso)
  if (!statSync(p).isDirectory()) return [...acc, p]
  for (const nome of readdirSync(p)) {
    if (nome === '__tests__') continue
    const figlio = join(p, nome)
    if (statSync(figlio).isDirectory()) tsFiles(join(percorso, nome), acc)
    else if (nome.endsWith('.ts')) acc.push(figlio)
  }
  return acc
}

describe('casualità imprevedibile nei percorsi sui metadati (FL-61)', () => {
  it('nessuna chiamata a Math.random()', () => {
    const colpevoli: string[] = []
    for (const percorso of PERCORSI) {
      for (const f of tsFiles(percorso)) {
        const src = senzaCommenti(readFileSync(f, 'utf8'))
        if (/Math\s*\.\s*random\s*\(/.test(src)) colpevoli.push(f.replace(process.cwd() + '/', ''))
      }
    }
    // Pre-fix questa fallisce con tre file: push/tick.ts, push/relayScan.ts,
    // relayQuery.ts.
    expect(colpevoli).toEqual([])
  })

  it('il jitter del tick usa la sorgente condivisa, non una copia locale', () => {
    // Se il mescolamento tornasse scritto a mano dentro `tick.ts`, il guardiano
    // sopra lo fermerebbe solo se usasse Math.random: una copia con WebCrypto
    // passerebbe, e due implementazioni diverse della stessa regola sono il modo
    // in cui la prossima diverge.
    const tick = readFileSync('functions/lib/push/tick.ts', 'utf8')
    expect(tick).toContain("from '../casuale'")
    expect(tick).toMatch(/mescola\(/)
  })

  it('gli id di sottoscrizione usano la sorgente condivisa', () => {
    for (const f of ['functions/lib/push/relayScan.ts', 'functions/lib/relayQuery.ts']) {
      const src = readFileSync(f, 'utf8')
      expect(src).toMatch(/suffissoCasuale\(/)
      expect(src).toContain('casuale')
    }
  })
})
