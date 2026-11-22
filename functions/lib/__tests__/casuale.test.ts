// FL-61: la casualità dei percorsi che devono essere imprevedibili.
//
// Il difetto era una proprietà dichiarata e assente: il jitter del push-tick
// esiste per l'UNLINKABILITY, e usava `Math.random()`, che è prevedibile. Un
// test non può misurare l'imprevedibilità (servirebbe osservare un attaccante che
// ricostruisce lo stato del PRNG), ma può misurare la cosa che la rende vera:
// **da dove viene l'entropia**. Questi test bloccano la sorgente — se qualcuno
// tornasse a `Math.random`, l'ordine non dipenderebbe più da WebCrypto e il test
// sulla sorgente di default cadrebbe.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { interoCasuale, mescola, suffissoCasuale } from '../casuale'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('interoCasuale', () => {
  it('resta dentro il limite e legge da WebCrypto', () => {
    const spia = vi.spyOn(globalThis.crypto, 'getRandomValues')
    for (let i = 0; i < 200; i++) {
      const n = interoCasuale(7)
      expect(n).toBeGreaterThanOrEqual(0)
      expect(n).toBeLessThan(7)
    }
    expect(spia).toHaveBeenCalled()
  })

  it('con limite 0 o 1 non serve entropia e non la consuma', () => {
    const spia = vi.spyOn(globalThis.crypto, 'getRandomValues')
    expect(interoCasuale(0)).toBe(0)
    expect(interoCasuale(1)).toBe(0)
    expect(spia).not.toHaveBeenCalled()
  })

  it('segue i byte che gli vengono dati (nessun ripiego nascosto)', () => {
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((buf) => {
      ;(buf as Uint32Array)[0] = 12
      return buf
    })
    expect(interoCasuale(5)).toBe(2) // 12 % 5
  })
})

describe('suffissoCasuale', () => {
  it('ha la lunghezza e l\'alfabeto attesi da un id di sottoscrizione', () => {
    const s = suffissoCasuale(8)
    expect(s).toHaveLength(8)
    expect(s).toMatch(/^[0-9a-z]{8}$/)
  })

  it('non ripete: 50 id generati sono tutti diversi', () => {
    const visti = new Set(Array.from({ length: 50 }, () => suffissoCasuale(8)))
    expect(visti.size).toBe(50)
  })
})

describe('mescola', () => {
  it('produce una permutazione: stessi elementi, nessuno perso', () => {
    const originale = Array.from({ length: 50 }, (_, i) => `p${i}`)
    const mescolato = mescola([...originale])
    expect([...mescolato].sort()).toEqual([...originale].sort())
  })

  it('la sorgente di PRODUZIONE e\' WebCrypto, non un PRNG qualsiasi', () => {
    // E' il test che vale per FL-61: senza argomento, l'entropia deve arrivare da
    // `crypto.getRandomValues`. Con `Math.random()` questa spia non verrebbe
    // chiamata, e l'ordine sarebbe prevedibile.
    const spia = vi.spyOn(globalThis.crypto, 'getRandomValues')
    mescola(Array.from({ length: 10 }, (_, i) => i))
    expect(spia).toHaveBeenCalled()
  })

  it('usa la sorgente iniettata: con un indice fisso la permutazione e\' nota', () => {
    // Sorgente finta che sceglie sempre l'ultimo indice: l'elemento i-esimo finisce
    // in testa e gli altri scalano, che e' esattamente cio' che fa Fisher-Yates.
    const out = mescola(['a', 'b', 'c', 'd'], () => 0)
    expect(out).toEqual(['b', 'c', 'd', 'a'])
  })

  it('non tocca liste vuote o di un elemento solo', () => {
    expect(mescola([])).toEqual([])
    expect(mescola(['solo'])).toEqual(['solo'])
  })

  it('mescola davvero: 20 elementi, almeno due ordini diversi su 20 tentativi', () => {
    const base = Array.from({ length: 20 }, (_, i) => i)
    const ordini = new Set(Array.from({ length: 20 }, () => mescola([...base]).join(',')))
    expect(ordini.size).toBeGreaterThan(1)
  })
})
