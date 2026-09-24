// §5 — il raccoglitore delle metriche, e il cablaggio che lo rende vivo.
//
// Due metà, e la seconda è quella che si degrada in silenzio:
//
//  1. il **raccoglitore** (percentili, tetti, contatori): funzioni pure, test
//     normali. Il caso che conta è il quantile con pochi campioni — con tre
//     misure il p95 è il massimo, e il test lo fissa perché è una scelta, non un
//     effetto collaterale;
//  2. il **cablaggio**: un raccoglitore che nessuno alimenta è un modulo con dei
//     test verdi e zero numeri. Qui si controlla il sorgente dei tre punti in cui
//     l'app deve registrare (invio DM, sblocco at-rest, esiti chiamate) e dei tre
//     in cui il server deve loggare (429, tick del push, notifica del push).
//     Pre-fix questo blocco è ROSSO: il modulo esiste, i punti che lo nutrono no.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  MAX_CAMPIONI,
  azzera,
  percentile,
  registraEsitoChiamata,
  registraLatenzaConsegna,
  registraSbloccoAtRest,
  riepilogo,
} from '../raccolta'

const leggi = (p: string) => readFileSync(p, 'utf8')

describe('raccolta delle metriche di §5', () => {
  beforeEach(() => azzera())

  it('senza campioni il quantile è null, non zero', () => {
    // Zero sarebbe una bugia: un tempo di consegna di zero millisecondi non
    // esiste, e un grafico che parte da zero nasconde «non ho misurato niente».
    expect(percentile([], 0.95)).toBeNull()
    expect(riepilogo().consegna).toEqual({ n: 0, p50: null, p95: null })
  })

  it('con pochi campioni il p95 è il massimo', () => {
    // Nearest-rank: il più piccolo valore sotto cui cade almeno il 95% dei
    // campioni. Con tre misure non esiste un p95, e dirlo è meglio che
    // interpolare un numero che nessuno ha osservato.
    expect(percentile([10, 20, 30], 0.95)).toBe(30)
    expect(percentile([10], 0.5)).toBe(10)
  })

  it('con cento campioni il p95 è il 95° valore, non l\'ultimo', () => {
    const cento = Array.from({ length: 100 }, (_, i) => i + 1)
    expect(percentile(cento, 0.95)).toBe(95)
    expect(percentile(cento, 0.5)).toBe(50)
  })

  it('conta i campioni di consegna e di sblocco, e il degrado separatamente', () => {
    registraLatenzaConsegna(120)
    registraLatenzaConsegna(300)
    registraSbloccoAtRest(400, true)
    registraSbloccoAtRest(9000, false)
    const r = riepilogo()
    expect(r.consegna.n).toBe(2)
    expect(r.consegna.p95).toBe(300)
    expect(r.sblocco.n).toBe(2)
    expect(r.sblocco.degrado).toBe(1)
    // Lo sblocco fallito si conta come campione E come degrado: i due numeri
    // rispondono a due domande diverse («quanto ci mette» / «quante volte non
    // ci riesce»), e il tasso li mette in rapporto.
    expect(r.sblocco.p95).toBe(9000)
  })

  it('tiene la finestra recente, non tutta la sessione', () => {
    for (let i = 1; i <= MAX_CAMPIONI + 50; i++) registraLatenzaConsegna(i)
    const r = riepilogo()
    expect(r.consegna.n).toBe(MAX_CAMPIONI)
    // Le prime 50 sono uscite: il campione più vecchio in finestra è il 51°.
    expect(percentile([], 0.5)).toBeNull()
    expect(r.consegna.p50).toBeGreaterThan(50)
  })

  it('ignora i valori impossibili invece di inquinare il quantile', () => {
    registraLatenzaConsegna(Number.NaN)
    registraLatenzaConsegna(-5)
    registraSbloccoAtRest(Number.POSITIVE_INFINITY, true)
    expect(riepilogo().consegna.n).toBe(0)
    expect(riepilogo().sblocco.n).toBe(0)
  })

  it('conta gli esiti delle chiamate per esito', () => {
    registraEsitoChiamata('answered')
    registraEsitoChiamata('answered')
    registraEsitoChiamata('missed')
    expect(riepilogo().chiamate).toEqual({ answered: 2, missed: 1 })
  })

  it('azzera riporta tutto a zero', () => {
    registraLatenzaConsegna(10)
    registraEsitoChiamata('failed')
    azzera()
    expect(riepilogo()).toEqual({
      consegna: { n: 0, p50: null, p95: null },
      sblocco: { n: 0, p95: null, degrado: 0 },
      chiamate: {},
    })
  })
})

describe('il cablaggio delle metriche esiste (pre-fix: rosso)', () => {
  const punti: { nome: string; file: string; atteso: string }[] = [
    { nome: 'invio DM (metrica 1)', file: 'src/lib/nostr/client.ts', atteso: 'registraLatenzaConsegna' },
    { nome: 'sblocco at-rest (metrica 7)', file: 'src/lib/nostr/remoteDbKey.ts', atteso: 'registraSbloccoAtRest' },
    { nome: 'esiti chiamate (metrica 5)', file: 'src/store/callStore.ts', atteso: 'registraEsitoChiamata' },
    { nome: '429 della reserve (metrica 6)', file: 'functions/api/entitlement/reserve.ts', atteso: 'logMetrica' },
    { nome: 'tick del push (metrica 4)', file: 'functions/api/push/tick.ts', atteso: 'logMetrica' },
    { nome: 'notifica del push (metrica 4)', file: 'functions/api/push/notify.ts', atteso: 'logMetrica' },
  ]

  for (const p of punti) {
    it(`${p.nome}: ${p.file} chiama ${p.atteso}`, () => {
      const src = leggi(p.file)
      expect(
        src,
        `${p.file} non chiama ${p.atteso}: il numero non viene raccolto, e la metrica resta «preparata» ` +
          'in eterno',
      ).toContain(p.atteso)
    })
  }

  it('il raccoglitore non spedisce niente e non tocca la rete', () => {
    // La dichiarazione in pagina dice che non c'è analytics, nemmeno first-party.
    // Una raccolta che chiamasse fetch/beacon la contraddirebbe: qui si fissa che
    // i numeri restano in memoria.
    const src = leggi('src/lib/metriche/raccolta.ts')
    for (const vietato of ['fetch(', 'sendBeacon', 'XMLHttpRequest', 'localStorage', 'indexedDB']) {
      expect(src, `la raccolta usa ${vietato}: esce dal dispositivo, contro la dichiarazione in pagina`).not.toContain(vietato)
    }
  })

  it('in produzione l\'oggetto di lettura non esiste', () => {
    const src = leggi('src/lib/metriche/raccolta.ts')
    // L'esposizione è dietro `import.meta.env.DEV`: in produzione non c'è.
    expect(src).toMatch(/if \(import\.meta\.env\.DEV\)/)
  })
})
