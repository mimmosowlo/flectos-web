// FL-07 (audit 2026-09-21): la privkey protetta da passkey non passa dal main thread.
//
// L'invariante I4 dice che la privkey non lascia il crypto worker. Lo sblocco con
// passkey lo violava nel punto più visibile: il main thread decifrava il blob e
// teneva l'hex, per consegnarlo subito dopo al worker con `storeKey`. La chiave
// attraversava JS in chiaro a OGNI sblocco biometrico, e i tre chiamanti la
// ricevevano nelle proprie variabili.
//
// La proprietà è sintattica — "le funzioni di sblocco non restituiscono la
// privkey, e a decifrare sul main thread resta solo la rivelazione chiesta
// dall'utente" — quindi si controlla il sorgente, come fanno
// `navigazioniLetterali.test.ts` e `confineChiaveDb.test.ts`.
//
// L'eccezione è deliberata e va difesa, non nascosta: `IdentityPanel` deve poter
// MOSTRARE la nsec su richiesta dell'utente. Vietare al main thread di vedere una
// chiave che sta per disegnare a schermo sarebbe teatro; la scelta giusta è
// isolarla in una funzione sola, così che nessun altro percorso la usi per sbaglio.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = 'src'

function tsFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === '__tests__') continue // il guardiano non vale per se stesso
      out.push(...tsFiles(p))
    } else if (/\.tsx?$/.test(name)) {
      out.push(p)
    }
  }
  return out
}

/** Le righe che contengono DUE token insieme: la proprietà è l'assenza della coppia. */
function righeCon(files: string[], pattern: RegExp): string[] {
  const colpevoli: string[] = []
  for (const f of files) {
    for (const [i, riga] of readFileSync(f, 'utf8').split('\n').entries()) {
      if (pattern.test(riga)) colpevoli.push(`${f}:${i + 1}: ${riga.trim().slice(0, 90)}`)
    }
  }
  return colpevoli
}

/**
 * I nomi delle funzioni di primo livello che contengono `pattern`.
 *
 * Serve per dire "QUALE funzione decifra", non "quante righe lo fanno": dopo FL-10
 * la decifratura della rivelazione ha un argomento in più (il salt del blob), e un
 * conteggio di stringhe si romperebbe a ogni firma che cambia — segnalando un
 * problema dove non c'è. Il nome della funzione, invece, è la proprietà vera.
 */
function funzioniCon(src: string, pattern: RegExp): string[] {
  const out = new Set<string>()
  let corrente = ''
  for (const riga of src.split('\n')) {
    const m = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)/.exec(riga)
    if (m) corrente = m[1]
    if (corrente && pattern.test(riga)) out.add(corrente)
  }
  return [...out].sort()
}

describe('la privkey della passkey non passa dal main thread (FL-07)', () => {
  it('nessuno sblocco riceve la privkey: le due cose non compaiono mai insieme', () => {
    // Pre-fix questa asserzione fallisce tre volte, una per chiamante:
    // `const { pubkey, privkeyHex, loginMethod } = await unlockWithPasskey()`.
    expect(
      righeCon(tsFiles(SRC), /unlockWithPasskey\w*.*privkeyHex|privkeyHex.*unlockWithPasskey\w*/),
    ).toEqual([])
  })

  it('sul main thread decifra il blob la rivelazione, e nient\'altro', () => {
    // `crypto.subtle.decrypt` è la decifratura con una chiave della passkey. Deve
    // stare in due funzioni sole: i segreti generici (dominio HKDF separato, non è
    // la privkey) e la rivelazione chiesta dall'utente. Pre-fix erano tre, perché
    // c'erano anche i due sblocchi che si tenevano la chiave.
    const passkey = readFileSync('src/lib/auth/passkey.ts', 'utf8')
    expect(funzioniCon(passkey, /crypto\.subtle\.decrypt\(/)).toEqual([
      'openWithPasskey',
      'revealPrivkeyWithPasskey',
    ])
  })

  it('lo sblocco passa dal worker, e il worker la chiave la CUSTODISCE', () => {
    const passkey = readFileSync('src/lib/auth/passkey.ts', 'utf8')
    expect(passkey).toContain('unwrapPrivkeyWithPrf')

    const client = readFileSync('src/lib/crypto/workerClient.ts', 'utf8')
    expect(client).toContain('unwrapPrivkeyWithPrf')

    // Il caso nel worker: la chiave decifrata va in `_privkeyBytes`, e il
    // messaggio di ritorno non la porta con sé. Se qualcuno "semplificasse"
    // restituendola al chiamante, questo test è l'unico che se ne accorge.
    const worker = readFileSync('src/workers/cryptoWorker.ts', 'utf8')
    const inizio = worker.indexOf("case 'UNWRAP_PRIVKEY_PRF'")
    expect(inizio).toBeGreaterThan(-1)
    const corpo = worker.slice(inizio, worker.indexOf("case 'SIGN_EVENT'", inizio))
    expect(corpo).toContain('_privkeyBytes = plain')
    const ritorno = corpo.slice(corpo.indexOf('postMessage'))
    expect(ritorno).not.toContain('plain')
    expect(ritorno).not.toContain('privkey')
  })

  it('l\'unico consumatore della rivelazione e\' il pannello dell\'identita\'', () => {
    const chiamanti: string[] = []
    for (const f of tsFiles(SRC)) {
      if (/revealPrivkeyWithPasskey/.test(readFileSync(f, 'utf8'))) chiamanti.push(f)
    }
    // La definizione + il pannello: nessun altro. Se ne comparisse un terzo,
    // sarebbe un percorso che si tiene la chiave senza che l'utente l'abbia chiesto.
    expect(chiamanti.sort()).toEqual([
      'src/components/auth/IdentityPanel.tsx',
      'src/lib/auth/passkey.ts',
    ])
  })
})
