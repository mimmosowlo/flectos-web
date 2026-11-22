import { afterEach, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { sqliteD1 } from './sqliteDb'
import { beginBlobUpload, blobObjectKey, publishBlobUpload, publishStoredBlobUpload, runBlobGc, BlobWorkBudget, STAGING_TTL_SEC } from '../blossom/objects'
import { runBlobRetention } from '../blossom/retention'
import { cancellaAccount } from '../account'
import { onRequest } from '../../blossom/[hash]'

const A = 'a'.repeat(64), B = 'b'.repeat(64), SHA = 'c'.repeat(64)
const handles: ReturnType<typeof sqliteD1>[] = []
afterEach(() => { for (const h of handles.splice(0)) h.sqlite.close() })
function fixture(legacy = false) {
  const h = sqliteD1(); handles.push(h)
  const dir = new URL('../../../migrations/', import.meta.url)
  for (const name of readdirSync(dir).filter(n => n.endsWith('.sql')).sort()) {
    if (legacy && name.startsWith('0023')) {
      h.sqlite.prepare('INSERT INTO blobs(sha256,pubkey_hex,size,created_at) VALUES(?,?,?,?)').run(SHA,A,4,0)
      h.sqlite.prepare('INSERT INTO blob_billing(sha256,is_free,size) VALUES(?,1,4)').run(SHA)
    }
    h.sqlite.exec(readFileSync(new URL(name,dir),'utf8'))
  }
  const bytes = new Map<string,string>()
  const deleted: string[] = []
  let deletion: (key: string) => Promise<void> = async () => {}
  const metadata = (key: string) => bytes.has(key) ? {
    key, size: bytes.get(key)!.length,
    writeHttpMetadata(headers: Headers) { headers.set('Content-Type','application/octet-stream') },
  } : null
  const bucket = {
    head: async (key: string) => metadata(key),
    get: async (key: string, opts?: {range?: {offset:number;length:number}}) => {
      const meta = metadata(key); if (!meta) return null
      const raw = bytes.get(key)!
      return { ...meta, body: opts?.range ? raw.slice(opts.range.offset,opts.range.offset+opts.range.length) : raw }
    },
    delete: async (key: string) => { deleted.push(key); await deletion(key); bytes.delete(key) },
    list: async ({prefix,limit,cursor}: {prefix:string;limit:number;cursor?:string}) => {
      const keys = [...bytes.keys()].filter(k=>k.startsWith(prefix) && (!cursor || k>cursor)).sort()
      const page = keys.slice(0,limit)
      return { objects: page.map(key=>({key})), truncated: keys.length>limit, cursor: keys.length>limit ? page.at(-1) : undefined }
    },
  } as unknown as R2Bucket
  const publish = async (pubkey=A, sha=SHA, now=100) => {
    const u = await beginBlobUpload(h.db,sha,pubkey,now); bytes.set(u.key,'data')
    expect(await publishStoredBlobUpload(h.db,bucket,u,{size:4,type:null,now,isFree:true})).toBe(true)
    return u
  }
  const remove = (pubkey=A,sha=SHA) => h.sqlite.prepare('DELETE FROM blobs WHERE sha256=? AND pubkey_hex=?').run(sha,pubkey)
  const scalar = (sql: string) => Object.values(h.sqlite.prepare(sql).get()!)[0]
  return { ...h, bytes, deleted, bucket, publish, remove, scalar, setDeletion: (fn: typeof deletion) => {deletion=fn} }
}
const gcOnly = {scanKeys:0,stagingLimit:0}
function deferred() { let resolve!: () => void; const promise = new Promise<void>(r=>{resolve=r}); return {promise,resolve} }

describe('immutable Blossom generations and durable collection (production SQL)', () => {
  it('backfills legacy keys and preserves public GET, HEAD, Range and ETag', async () => {
    const h=fixture(true); h.bytes.set(SHA,'data')
    expect(await blobObjectKey(h.db,SHA)).toBe(SHA)
    for (const [method,headers,status,body] of [
      ['GET',{},200,'data'], ['HEAD',{},200,''], ['GET',{Range:'bytes=1-2'},206,'at'],
      ['GET',{'If-None-Match':`"${SHA}"`},304,''],
    ] as const) {
      const response = await onRequest({request:new Request(`https://example.test/blossom/${SHA}`,{method,headers}),params:{hash:SHA},env:{DB:h.db,BLOSSOM_BUCKET:h.bucket}} as never) as Response
      expect(response.status).toBe(status); expect(await response.text()).toBe(body)
      expect(response.headers.get('ETag')).toBe(`"${SHA}"`)
    }
    expect(h.scalar("SELECT v FROM blossom_meta WHERE k='free_bytes'")).toBe(4)
  })

  it('publishes concurrent candidates with one head and one atomic billing increment', async () => {
    const h=fixture()
    const u=await beginBlobUpload(h.db,SHA,A,100), v=await beginBlobUpload(h.db,SHA,B,100)
    h.bytes.set(u.key,'data'); h.bytes.set(v.key,'data')
    const args={size:4,type:null,now:100,isFree:true}
    expect(await Promise.all([publishBlobUpload(h.db,u,args),publishBlobUpload(h.db,v,args)])).toEqual([true,true])
    expect(await publishBlobUpload(h.db,u,args)).toBe(true)
    expect(h.scalar('SELECT COUNT(*) FROM blob_heads')).toBe(1)
    expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(2)
    expect(h.scalar('SELECT COUNT(*) FROM blob_billing')).toBe(1)
    expect(h.scalar("SELECT v FROM blossom_meta WHERE k='free_bytes'")).toBe(4)
    h.remove(A); await runBlobGc(h.db,h.bucket,100,gcOnly)
    expect(await blobObjectKey(h.db,SHA)).toBe(u.key); expect(h.bytes.has(u.key)).toBe(true)
    expect(h.bytes.has(v.key)).toBe(false)
    h.remove(B); await runBlobGc(h.db,h.bucket,100,gcOnly)
    expect(h.bytes.size).toBe(0); expect(h.scalar("SELECT v FROM blossom_meta WHERE k='free_bytes'")).toBe(0)
  })

  it('retains failed deletion jobs and billing, then retries with backoff', async () => {
    const h=fixture(); const u=await h.publish(); h.remove()
    h.setDeletion(async ()=>{throw new Error('R2 unavailable')})
    expect((await runBlobGc(h.db,h.bucket,100,gcOnly)).gc_failed).toBe(1)
    expect(h.bytes.has(u.key)).toBe(true); expect(h.scalar('SELECT COUNT(*) FROM blob_billing')).toBe(1)
    expect((await runBlobGc(h.db,h.bucket,129,gcOnly)).objects_gc).toBe(0)
    h.setDeletion(async ()=>{})
    expect((await runBlobGc(h.db,h.bucket,130,gcOnly)).objects_gc).toBe(1)
    expect(h.scalar('SELECT COUNT(*) FROM blob_billing')).toBe(0)
  })

  it('fences a slow delete even after its lease expires and a new upload publishes', async () => {
    const h=fixture(); const old=await h.publish(); h.remove()
    const entered=deferred(), release=deferred()
    let calls=0
    h.setDeletion(async key=>{if (key===old.key && ++calls===1) {entered.resolve(); await release.promise}})
    const pending=runBlobGc(h.db,h.bucket,100,gcOnly); await entered.promise
    const fresh=await h.publish(A,SHA,101)
    expect(fresh.key).not.toBe(old.key)
    await runBlobGc(h.db,h.bucket,221,gcOnly)
    release.resolve(); await pending
    expect(h.deleted).toEqual([old.key,old.key])
    expect(await blobObjectKey(h.db,SHA)).toBe(fresh.key)
    expect(h.bytes.get(fresh.key)).toBe('data')
    expect(h.scalar("SELECT v FROM blossom_meta WHERE k='free_bytes'")).toBe(4)
  })

  it('rediscovers a put finishing after intent expiry and initial GC, without publishing it', async () => {
    const h=fixture(); const u=await beginBlobUpload(h.db,SHA,A,100)
    await runBlobGc(h.db,h.bucket,100+STAGING_TTL_SEC,{scanKeys:0})
    h.bytes.set(u.key,'data') // the original R2 put finishes after GC
    expect(await publishBlobUpload(h.db,u,{size:4,type:null,now:4000,isFree:true})).toBe(false)
    expect(await blobObjectKey(h.db,SHA)).toBeNull()
    expect((await runBlobGc(h.db,h.bucket,4000,{scanKeys:1})).scan_keys).toBe(1)
    expect(h.bytes.has(u.key)).toBe(false)
  })

  it('repairs an out-of-band missing object without losing owners; stale repair is fenced', async () => {
    const h=fixture(); const original=await h.publish(); h.bytes.delete(original.key)
    const repaired=await h.publish(B,SHA,101)
    expect(await blobObjectKey(h.db,SHA)).toBe(repaired.key)
    expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(2)
    const stale=await beginBlobUpload(h.db,SHA,A,102); h.bytes.set(stale.key,'data')
    expect(await publishBlobUpload(h.db,stale,{size:4,type:null,now:102,isFree:true,repairKey:original.key})).toBe(true)
    expect(await blobObjectKey(h.db,SHA)).toBe(repaired.key)
    await runBlobGc(h.db,h.bucket,102,gcOnly)
    expect(h.bytes.has(repaired.key)).toBe(true); expect(h.bytes.has(stale.key)).toBe(false)
  })

  it('cancels an account upload durably before it can publish late', async () => {
    const h=fixture(); const u=await beginBlobUpload(h.db,SHA,A,100)
    await cancellaAccount(h.db,h.bucket,A,101); h.bytes.set(u.key,'data')
    expect(await publishBlobUpload(h.db,u,{size:4,type:null,now:102,isFree:true})).toBe(false)
    await runBlobGc(h.db,h.bucket,102,gcOnly)
    expect(h.bytes.size).toBe(0); expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(0)
  })

  it('rolls back publication on billing failure and enforces generation guards', async () => {
    const h=fixture(); const u=await beginBlobUpload(h.db,SHA,A,100)
    h.sqlite.exec("CREATE TRIGGER reject_billing BEFORE INSERT ON blob_billing BEGIN SELECT RAISE(ABORT,'injected'); END")
    await expect(publishBlobUpload(h.db,u,{size:4,type:null,now:100,isFree:true})).rejects.toThrow('injected')
    expect(await blobObjectKey(h.db,SHA)).toBeNull(); expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(0)
    expect(h.scalar('SELECT state FROM blob_objects')).toBe('staging')
    h.sqlite.exec('DROP TRIGGER reject_billing')
    await publishBlobUpload(h.db,u,{size:4,type:null,now:100,isFree:true})
    expect(()=>h.sqlite.prepare('DELETE FROM blob_heads WHERE sha256=?').run(SHA)).toThrow('still has owners')
    expect(()=>h.sqlite.prepare('DELETE FROM blob_objects WHERE object_key=?').run(u.key)).toThrow('only retired')
    h.remove()
    expect(()=>h.sqlite.prepare("UPDATE blob_objects SET state='staging' WHERE object_key=?").run(u.key)).toThrow('invalid blob')
  })

  it('bounds collection by both operation ceilings and the deadline', async () => {
    const h=fixture()
    for (let i=0;i<8;i++) { const sha=i.toString(16).padStart(64,'0'); await h.publish(A,sha); h.remove(A,sha) }
    const budget=new BlobWorkBudget(11,2)
    expect((await runBlobGc(h.db,h.bucket,100,{...gcOnly,budget,limit:1000})).objects_gc).toBe(2)
    expect(budget.d1Reserved).toBe(11); expect(budget.r2Reserved).toBe(2)
    let clock=0; const elapsed=new BlobWorkBudget(500,50,10,()=>clock); clock=10
    expect((await runBlobGc(h.db,h.bucket,100,{budget:elapsed})).objects_gc).toBe(0)
    expect(elapsed.d1Reserved).toBe(0)
  })
})

describe('bounded retention and renewal race', () => {
  function expire(h: ReturnType<typeof fixture>) {
    h.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,paid_until,created_at,updated_at) VALUES(?,'blossom','gb','expired',1,0,0)").run(A)
  }
  it('limits ownership rows for one large account and makes repeated progress', async () => {
    const h=fixture(); expire(h)
    for (let i=0;i<37;i++) await h.publish(A,i.toString(16).padStart(64,'0'))
    const first=await runBlobRetention(h.db,h.bucket,10,10_000_000)
    expect(first.blobs_deleted).toBe(10); expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(27)
    for (let i=0;i<3;i++) await runBlobRetention(h.db,h.bucket,10,10_000_000)
    expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(0); expect(h.bytes.size).toBe(0)
    expect(first.d1_reserved).toBeLessThanOrEqual(500); expect(first.r2_reserved).toBeLessThanOrEqual(50)
  })

  it('processes only ten rows per page for an owner with ten thousand blobs', async () => {
    const h=fixture(); expire(h)
    const object=h.sqlite.prepare("INSERT INTO blob_objects(object_key,sha256,state,created_at) VALUES(?,?,'staging',0)")
    const head=h.sqlite.prepare('INSERT INTO blob_heads(sha256,object_key) VALUES(?,?)')
    const owner=h.sqlite.prepare('INSERT INTO blobs(sha256,pubkey_hex,size,created_at) VALUES(?,?,4,0)')
    const billing=h.sqlite.prepare('INSERT INTO blob_billing(sha256,is_free,size) VALUES(?,1,4)')
    h.sqlite.exec('BEGIN')
    for (let i=0;i<10000;i++) {
      const sha=i.toString(16).padStart(64,'0')
      const key=`objects/${sha}/00000000-0000-4000-8000-${i.toString(16).padStart(12,'0')}`
      object.run(key,sha); head.run(sha,key); owner.run(sha,A); billing.run(sha); h.bytes.set(key,'data')
    }
    h.sqlite.exec('COMMIT')
    expect((await runBlobRetention(h.db,h.bucket,10,10_000_000)).blobs_deleted).toBe(10)
    expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(9990); expect(h.deleted).toHaveLength(10)
    expect((await runBlobRetention(h.db,h.bucket,10,10_000_000)).blobs_deleted).toBe(10)
    expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(9980); expect(h.deleted).toHaveLength(20)
  })

  it('rechecks renewal between candidate selection and deletion', async () => {
    const h=fixture(); await h.publish(); expire(h)
    const prepare=h.db.prepare.bind(h.db)
    h.db.prepare=((sql: string)=> {
      const stmt=prepare(sql)
      if (!sql.includes('SELECT b.sha256,b.pubkey_hex')) return stmt
      return {...stmt,bind:(...args: unknown[])=> {
        const bound=stmt.bind(...args)
        return {...bound,all:async()=> {
          const result=await bound.all()
          h.sqlite.prepare("UPDATE entitlements SET status='active',paid_until=20000000 WHERE pubkey_hex=?").run(A)
          return result
        }}
      }}
    }) as typeof h.db.prepare
    expect((await runBlobRetention(h.db,h.bucket,10,10_000_000)).blobs_deleted).toBe(0)
    expect(h.scalar('SELECT COUNT(*) FROM blobs')).toBe(1); expect(h.bytes.size).toBe(1)
  })
})
