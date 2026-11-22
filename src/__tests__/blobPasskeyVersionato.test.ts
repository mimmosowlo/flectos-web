// FL-10 (audit 2026-09-21): il blob di backup della passkey e' versionato.
//
// Il difetto non era una riga sbagliata ma una porta a senso unico: i parametri
// della derivazione erano CODICE (una costante di modulo e un `info` fisso) e il
// blob non li dichiarava, quindi cambiare la derivazione avrebbe reso
// indecifrabile ogni blob gia' pubblicato. Con `v` e `kdfSalt` dentro il blob i
// parametri diventano dati, e la migrazione (ri-avvolgimento allo sblocco)
// diventa possibile.
//
// La proprieta' e' sintattica — "chi scrive un blob lo marca con la versione e
// con il suo salt; chi lo legge consulta la versione; nessuno scrive piu' con la
// derivazione storica" — quindi si controlla il sorgente, come fanno
// `navigazioniLetterali.test.ts` e `confineChiaveDb.test.ts`.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const PASSKEY = 'src/lib/auth/passkey.ts'
const BLOB = 'src/lib/crypto/passkeyBlob.ts'

describe('blob della passkey versionato (FL-10)', () => {
  it('chi scrive un blob lo marca con la versione corrente e con il suo salt', () => {
    const src = readFileSync(PASSKEY, 'utf8')
    // Pre-fix fallisce: il blob era `{ credentialId, iv, ct, loginMethod }` nudo.
    expect(src).toContain('blobCorrente(')
    expect(src).toContain('nuovoSalt()')
  })

  it('chi legge un blob consulta la versione, invece di assumere la derivazione corrente', () => {
    const src = readFileSync(PASSKEY, 'utf8')
    // Pre-fix fallisce: la decifratura usava la derivazione corrente e basta.
    expect(src).toContain('saltDi(blob)')
    expect(src).toContain('daRiAvvolgere(')
    // Migration is bound to the secret freshly unwrapped inside the worker.
    expect(src).toContain('result.rewrapped')
    expect(src).not.toContain('.wrapPrivkeyWithPrf(')
  })

  it('nessuna scrittura usa piu\' la derivazione storica: il salt e\' sempre esplicito', () => {
    // `deriveAesKey(prf)` con UN argomento significa "salt vuoto", cioe' la
    // derivazione di prima di FL-10. Sul percorso di scrittura non deve esistere
    // piu': i blob nuovi nascono con un salt proprio.
    const src = readFileSync(PASSKEY, 'utf8')
    const ripiego = src.match(/deriveAesKey\(\s*(prfOutput|got\.prf)\s*\)/g) ?? []
    expect(ripiego).toEqual([])
  })

  it('il modulo del formato dichiara le versioni e la regola del legacy', () => {
    const src = readFileSync(BLOB, 'utf8')
    expect(src).toContain('VERSIONE_BLOB_CORRENTE')
    expect(src).toContain('VERSIONE_LEGACY')
    // La regola che protegge le identita' gia' salvate: assente = versione 1.
    expect(src).toMatch(/typeof blob\.v === 'number'/)
  })

  it('la derivazione storica resta raggiungibile: e\' l\'unico modo di aprire i blob vecchi', () => {
    const src = readFileSync('src/lib/crypto/passkeyKey.ts', 'utf8')
    expect(src).toContain('HKDF_SALT_LEGACY')
    expect(src).toMatch(/salt: BufferSource = HKDF_SALT_LEGACY/)
  })
})
