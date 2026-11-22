// FL-07 (audit 2026-09-21): il confine di chiave del crypto worker.
//
// L'invariante è I4: la privkey non lascia il worker. Un secondo confine, più
// debole ma reale, è che il MAIN THREAD non debba avere i byte della chiave del
// Drive se non gli servono. Serviva a una cosa sola — costruire l'escrow NIP-78,
// che è un blob PUBBLICO — e per farlo il client del worker esportava i 32 byte
// HKDF e li consegnava a JS. Ora quel ciphertext lo costruisce il worker.
//
// Perché un guardiano e non solo il codice: l'API comoda (`getDbKeyHex`) è la
// prima cosa che qualcuno aggiungerà di nuovo la prossima volta che serve "solo
// il valore della chiave" per una funzione nuova. La proprietà qui è sintattica —
// "nessun modulo del main thread esporta o deriva la chiave grezza" — quindi si
// controlla il sorgente, come fanno `navigazioniLetterali.test.ts` e
// `gateAvatarRemoti.test.ts`.
//
// Il gemello server non esiste: è una proprietà del client web.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SRC = 'src'

/** I due file che POSSONO toccare la chiave grezza: il modulo che la deriva e il
 *  worker che la custodisce. Sono lo stesso confine: il worker importa dal
 *  modulo, e nessuno dei due gira sul main thread. */
const CONFINE = ['src/lib/crypto/dbKey.ts', 'src/workers/cryptoWorker.ts']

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

/** I file (fuori dal confine) che contengono `pattern`. */
function fuoriDalConfine(pattern: RegExp): string[] {
  return tsFiles(SRC)
    .filter((f) => !CONFINE.includes(f))
    .filter((f) => pattern.test(readFileSync(f, 'utf8')))
}

describe('confine di chiave del crypto worker (FL-07)', () => {
  it('nessuna API del client del worker restituisce la DB-key grezza', () => {
    // Il nome è quello dell'API rimossa. Vietarlo per intero, e non solo la
    // chiamata, è deliberato: se qualcuno lo riscrive, deve riscriverlo altrove e
    // spiegare perché — non reintrodurlo dov'era.
    expect(fuoriDalConfine(/getDbKeyHex/)).toEqual([])
  })

  it('la derivazione ESTRAIBILE della DB-key vive solo nel confine', () => {
    // `deriveDbKeyAes(..., true)` è la variante che può esportare i byte: serve a
    // costruire l'escrow, e per questo sta nel worker. Sul main thread servirebbe
    // solo per farsi consegnare la chiave, cioè per riaprire il buco.
    expect(fuoriDalConfine(/deriveDbKeyAes\s*\(/)).toEqual([])
  })

  it('il ciphertext di escrow si costruisce solo a partire dalla privkey del worker', () => {
    // La funzione pura prende i byte della privkey come primo argomento: il
    // chiamante legittimo è il worker, con la sua `_privkeyBytes`. Il main thread
    // chiama il METODO omonimo del client, che manda solo la propria pubkey.
    expect(fuoriDalConfine(/dbKeyEscrowCiphertext\s*\(\s*_privkeyBytes/)).toEqual([])
  })
})
