// Export e cancellazione account (F-13). La cancellazione è irreversibile e
// tocca sei tabelle più R2: è esattamente il tipo di codice che non si prova in
// produzione.
//
// Il fake di D1 qui sotto non è un motore SQL: riconosce le query che questo
// modulo emette e tiene il conto di cosa è stato letto, scritto e cancellato.
// Basta a bloccare le invarianti che contano, che non sono "la SQL è giusta" ma
// "non cancella l'oggetto di qualcun altro" e "non dimentica una tabella".

import { describe, it, expect } from 'vitest'
import { esportaAccount, cancellaAccount } from '../account'
import { CODICI } from '../codici'

const PUBKEY = 'a'.repeat(64)
const ALTRA = 'b'.repeat(64)

interface Riga { [k: string]: unknown }

/** Fake minimale di D1: abbastanza per le query di account.ts. */
function fakeDb(dati: {
  blobs?: { sha256: string; pubkey_hex: string }[]
  blob_billing?: { sha256: string; is_free: number; size: number }[]
}) {
  const blobs = [...(dati.blobs ?? [])]
  const billing = [...(dati.blob_billing ?? [])]
  const eseguite: string[] = []

  function esegui(sql: string, args: unknown[]) {
    const norm = sql.replace(/\s+/g, ' ').trim()
    eseguite.push(norm)

    if (norm.startsWith('SELECT sha256 FROM blobs WHERE pubkey_hex')) {
      return { results: blobs.filter(b => b.pubkey_hex === args[0]).map(b => ({ sha256: b.sha256 })) }
    }
    if (norm.startsWith('SELECT COUNT(*) AS n FROM blobs WHERE sha256')) {
      return { first: { n: blobs.filter(b => b.sha256 === args[0]).length } }
    }
    if (norm.startsWith('SELECT is_free, size FROM blob_billing')) {
      return { first: billing.find(b => b.sha256 === args[0]) ?? null }
    }
    if (norm.startsWith('DELETE FROM blobs WHERE pubkey_hex')) {
      const prima = blobs.length
      for (let i = blobs.length - 1; i >= 0; i--) if (blobs[i].pubkey_hex === args[0]) blobs.splice(i, 1)
      return { changes: prima - blobs.length }
    }
    if (norm.startsWith('DELETE FROM blob_billing')) {
      const prima = billing.length
      for (let i = billing.length - 1; i >= 0; i--) if (billing[i].sha256 === args[0]) billing.splice(i, 1)
      return { changes: prima - billing.length }
    }
    // Le altre SELECT dell'export tornano vuote, le altre DELETE/UPDATE 1 riga:
    // qui interessa CHE vengano emesse, non su quali dati.
    if (norm.startsWith('SELECT')) return { results: [] }
    return { changes: 1 }
  }

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          const r = esegui(sql, args)
          return {
            all: async () => ({ results: (r as { results?: Riga[] }).results ?? [] }),
            first: async () => (r as { first?: unknown }).first ?? null,
            run: async () => ({ meta: { changes: (r as { changes?: number }).changes ?? 0 } }),
          }
        },
      }
    },
  } as unknown as D1Database

  return { db, eseguite, blobs, billing }
}

function fakeBucket() {
  const cancellati: string[] = []
  return {
    bucket: { delete: async (k: string) => { cancellati.push(k) } } as unknown as R2Bucket,
    cancellati,
  }
}

describe('esportaAccount', () => {
  it('interroga tutte e cinque le aree di dati', async () => {
    const { db, eseguite } = fakeDb({})
    await esportaAccount(db, PUBKEY, 1000)
    const tabelle = ['FROM names', 'FROM entitlements', 'FROM blobs', 'FROM push_subs', 'FROM reminder_log']
    for (const t of tabelle) {
      expect(eseguite.some(s => s.includes(t)), `manca la lettura di ${t}`).toBe(true)
    }
  })

  it('non usa SELECT *, le colonne sono scelte', async () => {
    const { db, eseguite } = fakeDb({})
    await esportaAccount(db, PUBKEY, 1000)
    expect(eseguite.some(s => s.includes('SELECT *'))).toBe(false)
  })

  it('dichiara cosa NON contiene, con codici e non con frasi', async () => {
    const { db } = fakeDb({})
    const out = await esportaAccount(db, PUBKEY, 1000)
    expect(out.pubkey_hex).toBe(PUBKEY)
    // Le note sono CODICI STABILI, non frasi: la prosa vive nel dizionario del
    // client, che è l'unico posto in cui esiste una traduzione. Confrontare una
    // parola italiana qui legherebbe il test alla lingua dell'API, che è
    // esattamente ciò che questo step ha tolto.
    expect(out.note).toEqual([
      CODICI.ACCOUNT_EXPORT_NOTE_MESSAGES,
      CODICI.ACCOUNT_EXPORT_NOTE_BLOBS,
      CODICI.ACCOUNT_EXPORT_NOTE_PUSH,
      CODICI.ACCOUNT_EXPORT_NOTE_INBOX,
    ])
  })
})

describe('cancellaAccount', () => {
  it('revoca i nomi invece di cancellarli', async () => {
    const { db, eseguite } = fakeDb({})
    await cancellaAccount(db, undefined, PUBKEY, 1000)
    // Un nome NIP-05 è un identificatore pubblico: cancellare la riga lo
    // renderebbe subito ri-registrabile, e chi scriveva a quell'indirizzo
    // finirebbe a scrivere a un estraneo.
    expect(eseguite.some(s => s.startsWith('UPDATE names') && s.includes("'revoked'"))).toBe(true)
    expect(eseguite.some(s => s.startsWith('DELETE FROM names'))).toBe(false)
  })

  it('rimuove ogni tabella che l\'export dichiara', async () => {
    const { db, eseguite } = fakeDb({})
    await cancellaAccount(db, undefined, PUBKEY, 1000)
    for (const t of ['DELETE FROM entitlements', 'DELETE FROM push_subs', 'DELETE FROM reminder_log', 'DELETE FROM blobs']) {
      expect(eseguite.some(s => s.startsWith(t)), `manca ${t}`).toBe(true)
    }
  })

  it('cancella da R2 solo i blob rimasti senza proprietari', async () => {
    // `solo` è solo suo; `condiviso` ce l'ha anche un'altra pubkey.
    const { db } = fakeDb({
      blobs: [
        { sha256: 'c'.repeat(64), pubkey_hex: PUBKEY },
        { sha256: 'd'.repeat(64), pubkey_hex: PUBKEY },
        { sha256: 'd'.repeat(64), pubkey_hex: ALTRA },
      ],
    })
    const { bucket, cancellati } = fakeBucket()
    const esito = await cancellaAccount(db, bucket, PUBKEY, 1000)

    expect(cancellati).toEqual(['c'.repeat(64)])
    expect(cancellati).not.toContain('d'.repeat(64))
    expect(esito.blob_rimossi).toBe(2) // due proprietà tolte
    expect(esito.oggetti_cancellati).toBe(1) // un solo oggetto orfano
  })

  it('non tocca R2 quando il bucket non è configurato', async () => {
    const { db } = fakeDb({ blobs: [{ sha256: 'c'.repeat(64), pubkey_hex: PUBKEY }] })
    const esito = await cancellaAccount(db, undefined, PUBKEY, 1000)
    expect(esito.oggetti_cancellati).toBe(1) // contato comunque: il billing va liberato
  })

  it('libera il billing dei blob orfani', async () => {
    const { db, eseguite, billing } = fakeDb({
      blobs: [{ sha256: 'c'.repeat(64), pubkey_hex: PUBKEY }],
      blob_billing: [{ sha256: 'c'.repeat(64), is_free: 1, size: 100 }],
    })
    const { bucket } = fakeBucket()
    await cancellaAccount(db, bucket, PUBKEY, 1000)
    expect(eseguite.some(s => s.includes('blossom_meta') && s.includes('free_bytes'))).toBe(true)
    expect(billing).toHaveLength(0)
  })
})

describe('export e cancellazione restano allineati', () => {
  // L'invariante che conta davvero: se si aggiunge una tabella all'export senza
  // aggiungerla alla cancellazione, si finisce per dire all'utente che un dato
  // esiste senza dargli modo di toglierlo.
  it('ogni tabella letta dall\'export è anche svuotata o revocata', async () => {
    const lettura = fakeDb({})
    await esportaAccount(lettura.db, PUBKEY, 1000)
    const scrittura = fakeDb({})
    await cancellaAccount(scrittura.db, undefined, PUBKEY, 1000)

    const tabelleLette = new Set<string>()
    for (const s of lettura.eseguite) {
      const m = /FROM ([a-z_]+)/.exec(s)
      if (m) tabelleLette.add(m[1])
    }
    const toccate = scrittura.eseguite.join(' ')
    for (const t of tabelleLette) {
      expect(toccate, `la tabella ${t} è nell'export ma non nella cancellazione`).toContain(t)
    }
    expect(tabelleLette.size).toBeGreaterThanOrEqual(5)
  })
})
