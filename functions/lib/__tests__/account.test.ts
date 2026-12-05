import { afterEach, describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from './sqliteDb'
import { runBlobGc } from '../blossom/objects'
import {blobGcHealth} from '../blossom/gcHealth'
import { esportaAccount, cancellaAccount } from '../account'
import { CODICI } from '../codici'
import { REVOKE_GRACE_SEC } from '../lifecycle'

const PUBKEY = 'a'.repeat(64)
const ALTRA = 'b'.repeat(64)

const databases: ReturnType<typeof sqliteD1>[] = []
afterEach(() => { for (const h of databases.splice(0)) h.sqlite.close() })

/** Real schema/triggers; capture statements only for export/delete alignment. */
function fakeDb(dati: {
  blobs?: { sha256: string; pubkey_hex: string }[]
  blob_billing?: { sha256: string; is_free: number; size: number }[]
}) {
  const h = sqliteD1(); databases.push(h)
  const directory = new URL('../../../migrations/', import.meta.url)
  for (const file of readdirSync(directory).filter(f => f.endsWith('.sql')).sort()) {
    if (file.startsWith('0023')) {
      for (const row of dati.blobs ?? []) h.sqlite.prepare(
        "INSERT INTO blobs(sha256,pubkey_hex,size,type,created_at) VALUES(?,?,100,'application/octet-stream',0)",
      ).run(row.sha256,row.pubkey_hex)
      for (const row of dati.blob_billing ?? []) h.sqlite.prepare(
        'INSERT INTO blob_billing(sha256,is_free,size) VALUES(?,?,?)',
      ).run(row.sha256,row.is_free,row.size)
    }
    h.sqlite.exec(readFileSync(new URL(file,directory),'utf8'))
  }
  const eseguite: string[] = []
  const original = h.db.prepare.bind(h.db)
  h.db.prepare = ((sql: string) => { eseguite.push(sql.replace(/\s+/g,' ').trim()); return original(sql) }) as typeof h.db.prepare
  return { db:h.db, sqlite:h.sqlite, eseguite,
    get blobs() { return h.sqlite.prepare('SELECT * FROM blobs').all() },
    get billing() { return h.sqlite.prepare('SELECT * FROM blob_billing').all() },
  }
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

  it('il nome resta in quarantena: nessuno può riprenderlo subito (W-SEC-6)', async () => {
    const { db, sqlite } = fakeDb({})
    sqlite.prepare("INSERT INTO names(name,pubkey_hex,status,tier,created_at,updated_at,expires_at) VALUES('alice',?,'active','1y',0,0,99999999)").run(PUBKEY)
    await cancellaAccount(db, undefined, PUBKEY, 1000)
    const riga = sqlite.prepare("SELECT status, pubkey_hex, grace_until FROM names WHERE name='alice'").get() as
      { status: string; pubkey_hex: string; grace_until: number }
    expect(riga.status).toBe('revoked')
    // La pubkey azzerata (GDPR) non combacia con nessuno: nella finestra il nome
    // non è riprendibile da nessuno, e reserve.ts lo libera solo a finestra chiusa.
    expect(riga.pubkey_hex).toBe('0'.repeat(64))
    expect(riga.grace_until).toBe(1000 + REVOKE_GRACE_SEC)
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
    expect(cancellati).toEqual([])
    await runBlobGc(db, bucket, 1000, { scanKeys: 0, stagingLimit: 0 })

    expect(cancellati).toEqual(['c'.repeat(64)])
    expect(cancellati).not.toContain('d'.repeat(64))
    expect(esito.blob_rimossi).toBe(2) // due proprietà tolte
    expect(esito.oggetti_cancellati).toBe(0) // GC durable eseguita separatamente
    expect(esito.pulizia_fisica).toBe('pending')
    expect(esito.pulizia_fisica_bloccata).toBe(false)
  })

  it('non tocca R2 quando il bucket non è configurato', async () => {
    const { db } = fakeDb({ blobs: [{ sha256: 'c'.repeat(64), pubkey_hex: PUBKEY }] })
    const esito = await cancellaAccount(db, undefined, PUBKEY, 1000)
    expect(esito.oggetti_cancellati).toBe(0) // senza bucket resta una cancellazione pendente
    expect(esito.pulizia_fisica).toBe('pending')
    expect(esito.pulizia_fisica_bloccata).toBe(true)
    expect((await blobGcHealth(db,false,1000))).toMatchObject({pending_objects:1,due_objects:1,blocked_by_missing_bucket:true})
  })

  it('libera il billing dei blob orfani', async () => {
    const h = fakeDb({
      blobs: [{ sha256: 'c'.repeat(64), pubkey_hex: PUBKEY }],
      blob_billing: [{ sha256: 'c'.repeat(64), is_free: 1, size: 100 }],
    })
    const { bucket } = fakeBucket()
    await cancellaAccount(h.db, bucket, PUBKEY, 1000)
    expect(h.billing).toHaveLength(1)
    await runBlobGc(h.db, bucket, 1000, { scanKeys: 0, stagingLimit: 0 })
    expect(h.sqlite.prepare("SELECT v FROM blossom_meta WHERE k='free_bytes'").get()!.v).toBe(0)
    expect(h.billing).toHaveLength(0)
  })
  it('preserves a failed physical deletion as observable durable work and retries after backoff',async()=>{
    const key='c'.repeat(64),h=fakeDb({blobs:[{sha256:key,pubkey_hex:PUBKEY}],blob_billing:[{sha256:key,is_free:1,size:100}]})
    const {bucket}=fakeBucket();bucket.delete=async()=>{throw new Error('R2 temporarily unavailable')}
    const result=await cancellaAccount(h.db,bucket,PUBKEY,1000)
    expect(result.pulizia_fisica).toBe('pending')
    expect((await runBlobGc(h.db,bucket,1000,{scanKeys:0,stagingLimit:0})).gc_failed).toBe(1)
    expect(await blobGcHealth(h.db,true,1000)).toMatchObject({pending_objects:1,retried_objects:1,due_objects:0})
    expect(h.billing).toHaveLength(1)
    const deleted:string[]=[];bucket.delete=async k=>{deleted.push(k as string)}
    await runBlobGc(h.db,bucket,1031,{scanKeys:0,stagingLimit:0})
    expect(deleted).toEqual([key]);expect(h.billing).toHaveLength(0)
    expect((await blobGcHealth(h.db,true,1031)).pending_objects).toBe(0)
  })
  it('does not claim physical deletion for a shared generation still owned by another account',async()=>{
    const h=fakeDb({blobs:[{sha256:'d'.repeat(64),pubkey_hex:PUBKEY},{sha256:'d'.repeat(64),pubkey_hex:ALTRA}]})
    const result=await cancellaAccount(h.db,undefined,PUBKEY,1000)
    expect(result.pulizia_fisica).toBe('not_needed');expect(result.pulizia_fisica_bloccata).toBe(false)
    expect((await blobGcHealth(h.db,false,1000)).pending_objects).toBe(0)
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
