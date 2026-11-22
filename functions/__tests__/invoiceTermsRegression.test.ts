import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { finalizeEvent, getPublicKey } from 'nostr-tools'
import { sqliteD1 } from '../lib/__tests__/sqliteDb'
import { sha256Hex } from '../lib/nip98'
import { onRequestPost as reserveName } from '../api/nip05/reserve'
import { onRequestPost as renewName } from '../api/nip05/renew'
import { onRequestPost as reserveService } from '../api/entitlement/reserve'
import { onRequestPost as renewService } from '../api/entitlement/renew'
import { settleByPaymentHash } from '../lib/settle'
import { settleGenericOutcome } from '../lib/pay/settle'
import { reconcilePayments } from '../lib/pay/reconciliation'
import { purchaseTerms, writeInvoice, recoverInvoiceTerms } from '../lib/pay/terms'
import { cancellaAccount } from '../lib/account'
import { NIP05_POLICY } from '../../shared/nip05Policy'
import { getTierDef } from '../lib/pay/services'
import { TIER_PRICES_SAT, type LightningProvider } from '../lib/lightning'
import type { Env } from '../lib/db'

const NOW=1_800_000_000, YEAR=31536000, SK=new Uint8Array(32).fill(7), PK=getPublicKey(SK)
let h: ReturnType<typeof sqliteD1>, env: Env, serial: number, nonce: number, external: Map<string,string>, amounts: Map<string,number>
let paid: boolean
const hash=(i:number)=>i.toString(16).padStart(64,'0')
const provider: LightningProvider = {
  createInvoice: async()=> { throw new Error('Use actual HTTP invoice adapter') },
  getIncomingPayment: async key=>({isPaid:paid,receivedSat:amounts.get(key)??10000,externalId:external.get(key)??null}),
}
async function call(kind:'nip05'|'entitlement', action:'reserve'|'renew', tier?:string) {
  const url=`https://flectos.com/api/${kind}/${action}`
  const body=JSON.stringify(kind==='nip05'?{name:'alice',tier:tier??'1y',pubkey_hex:PK}:{service:'inbox',tier:tier??'base_1y'})
  const event=finalizeEvent({kind:27235,created_at:NOW,content:'',tags:[['u',url],['method','POST'],['payload',await sha256Hex(body)],['nonce',String(++nonce)]]},SK)
  const request=new Request(url,{method:'POST',body,headers:{Authorization:'Nostr '+btoa(JSON.stringify(event))}})
  const handler=kind==='nip05'?(action==='reserve'?reserveName:renewName):(action==='reserve'?reserveService:renewService)
  return handler({request,env} as never)
}
beforeEach(()=>{
  h=sqliteD1(); const dir=new URL('../../migrations/',import.meta.url)
  for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort()) h.sqlite.exec(readFileSync(new URL(f,dir),'utf8'))
  h.sqlite.exec('DELETE FROM names')
  env={DB:h.db,PHOENIXD_URL:'https://payments.example',PHOENIXD_PASSWORD:'fixture'} as Env
  serial=0;nonce=0;external=new Map();amounts=new Map();paid=false
  vi.spyOn(Date,'now').mockReturnValue(NOW*1000)
  vi.stubGlobal('fetch',vi.fn(async(input:string|Request|URL,init?:RequestInit)=>{
    if(String(input).endsWith('/createinvoice')) {
      const args=new URLSearchParams(init?.body as string), key=hash(++serial)
      external.set(key,args.get('externalId')!);amounts.set(key,Number(args.get('amountSat')))
      return Response.json({paymentHash:key,serialized:`lnbc-${serial}`,amountSat:Number(args.get('amountSat'))})
    }
    return Response.json({isPaid:paid,receivedSat:10000,externalId:external.get(String(input).split('/').at(-1)!)??null})
  }))
})
afterEach(()=>{h.sqlite.close();vi.restoreAllMocks();vi.unstubAllGlobals()})

describe('immutable invoice offers and anonymous in-flight reconciliation, actual SQL',()=>{
  it('uses NIP05 amount and duration captured by the real reserve handler despite changed catalog',async()=>{
    expect((await call('nip05','reserve')).status).toBe(201)
    const tier=NIP05_POLICY.tiers.find(t=>t.id==='1y')!, old={...tier}, oldPrice=TIER_PRICES_SAT['1y']
    try {
      tier.priceSat=30000;tier.durationSec=10;TIER_PRICES_SAT['1y']=30000;paid=true
      expect(await settleByPaymentHash(h.db,provider,hash(1),NOW)).toBe('activated')
      expect(h.sqlite.prepare("SELECT expires_at FROM names WHERE name='alice'").get()!.expires_at).toBe(NOW+YEAR)
      expect(h.sqlite.prepare('SELECT amount_sat,duration_sec FROM payment_reconciliation').get()).toMatchObject({amount_sat:2500,duration_sec:YEAR})
    } finally {Object.assign(tier,old);TIER_PRICES_SAT['1y']=oldPrice}
  })
  it('extends renewal from settlement time/current expiry with the purchased duration, not a frozen absolute date',async()=>{
    h.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,paid_until,created_at,updated_at) VALUES(?,'inbox','base_1y','active',?,0,0)").run(PK,NOW+1000)
    const response=await call('entitlement','renew');expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({reserved_until:NOW+900})
    const def=getTierDef('inbox','base_1y')!,old={...def}
    try {
      def.priceSat=20000;def.durationSec=10;paid=true
      expect((await settleGenericOutcome(h.db,provider,hash(1),NOW+2000)).result).toBe('renewed')
      expect(h.sqlite.prepare('SELECT paid_until FROM entitlements').get()!.paid_until).toBe(NOW+2000+YEAR)
    } finally {Object.assign(def,old)}
  })
  it('settles a removed entitlement tier using the stored offer',async()=>{
    await writeInvoice(h.db,{hash:hash(1),service:'inbox',pubkey:PK,now:NOW,terms:{amountSat:600,durationSec:321,tier:'retired_edition'}},
      h.db.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,created_at,updated_at) VALUES(?,'inbox','retired_edition','pending',?,0,0)").bind(PK,hash(1)))
    external.set(hash(1),`flectos:inbox:${PK}:retired_edition`);paid=true
    expect((await settleGenericOutcome(h.db,provider,hash(1),NOW)).result).toBe('activated')
    expect(h.sqlite.prepare('SELECT paid_until FROM entitlements').get()!.paid_until).toBe(NOW+321)
  })
  it('does not invent terms for invoices captured by old writers; paid legacy becomes a durable orphan',async()=>{
    h.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,created_at,updated_at) VALUES(?,'inbox','base_1y','pending',?,0,0)").run(PK,hash(1))
    external.set(hash(1),`flectos:inbox:${PK}:base_1y`);paid=true
    expect(h.sqlite.prepare('SELECT terms_source,amount_sat,duration_sec FROM payment_reconciliation').get()).toMatchObject({terms_source:'legacy_unknown',amount_sat:null,duration_sec:null})
    expect((await settleGenericOutcome(h.db,provider,hash(1),NOW)).result).toBe('unknown')
    expect(h.sqlite.prepare('SELECT received_sat FROM orphan_payments').get()!.received_sat).toBe(10000)
    expect(h.sqlite.prepare('SELECT status FROM entitlements').get()!.status).toBe('pending')
  })
  it('keeps an anonymous pending invoice and discovers payment after account deletion via cron',async()=>{
    expect((await call('entitlement','reserve')).status).toBe(201)
    await cancellaAccount(h.db,undefined,PK,NOW)
    expect(h.sqlite.prepare('SELECT pubkey_hex,name,account_deleted FROM payment_reconciliation').get()).toMatchObject({pubkey_hex:'',name:null,account_deleted:1})
    paid=true
    expect(await reconcilePayments(h.db,provider,NOW)).toMatchObject({checked:1,paid:1,credited:0})
    expect(h.sqlite.prepare('SELECT external_id,pubkey_hex,name,result,received_sat FROM orphan_payments').get()).toMatchObject({external_id:null,pubkey_hex:null,name:null,result:'account_deleted',received_sat:10000})
    expect(h.sqlite.prepare('SELECT * FROM entitlements').all()).toHaveLength(0)
  })
  it('deletion while provider lookup is in flight cannot resurrect name or leak its external id',async()=>{
    await call('nip05','reserve')
    let release!:()=>void;const gate=new Promise<void>(r=>{release=r})
    const source={...provider,getIncomingPayment:async()=>{await gate;return{isPaid:true,receivedSat:2500,externalId:'flectos:nip05:alice:1y'}}}
    const settlement=settleByPaymentHash(h.db,source,hash(1),NOW)
    await cancellaAccount(h.db,undefined,PK,NOW);release()
    expect(await settlement).toBe('ignored')
    expect(h.sqlite.prepare("SELECT pubkey_hex,status FROM names WHERE name='alice'").get()).toMatchObject({pubkey_hex:'0'.repeat(64),status:'revoked'})
    expect(h.sqlite.prepare('SELECT external_id,name,pubkey_hex FROM orphan_payments').get()).toMatchObject({external_id:null,name:null,pubkey_hex:null})
  })
  it('deletion after settlement reads but before credit is protected by SQL and anonymous orphan trigger',async()=>{
    await call('entitlement','reserve');paid=true
    const original=h.db.prepare.bind(h.db);let intercepted=false
    h.db.prepare=((sql:string)=>{
      const statement=original(sql)
      if(!sql.startsWith('SELECT * FROM entitlements'))return statement
      const bind=statement.bind.bind(statement)
      statement.bind=((...args:unknown[])=>{
        const bound=bind(...args),first=bound.first.bind(bound)
        bound.first=(async()=>{const row=await first();if(!intercepted){intercepted=true;await cancellaAccount(h.db,undefined,PK,NOW)}return row}) as typeof bound.first
        return bound
      }) as typeof statement.bind
      return statement
    }) as typeof h.db.prepare
    expect((await settleGenericOutcome(h.db,provider,hash(1),NOW)).result).toBe('ignored')
    expect(h.sqlite.prepare('SELECT external_id,pubkey_hex,name FROM orphan_payments').get()).toMatchObject({external_id:null,pubkey_hex:null,name:null})
  })
  it('rolls back offer insert if the reservation write fails and refuses mutations to committed terms',async()=>{
    const args={hash:hash(1),service:'inbox' as const,pubkey:PK,now:NOW,terms:purchaseTerms('inbox','base_1y')}
    await expect(writeInvoice(h.db,args,h.db.prepare('INSERT INTO missing_table(x) VALUES(1)'))).rejects.toThrow()
    expect(h.sqlite.prepare('SELECT * FROM payment_reconciliation').all()).toHaveLength(0)
    await call('entitlement','reserve')
    expect(()=>h.sqlite.prepare('UPDATE payment_reconciliation SET amount_sat=1').run()).toThrow('invoice terms are immutable')
  })
  it('NIP05 renewal returns the same explicit fifteen-minute deadline as its invoice',async()=>{
    h.sqlite.prepare("INSERT INTO names(name,pubkey_hex,status,tier,expires_at,created_at,updated_at) VALUES('alice',?,'active','1y',?,0,0)").run(PK,NOW+1000)
    const response=await call('nip05','renew');expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({reserved_until:NOW+900})
  })
  it('reserves fresh work and old overdue work in a large backlog, then times out provider without resolving invoices',async()=>{
    const insert=h.sqlite.prepare("INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at) VALUES(?,'inbox',?,0)")
    for(let i=10;i<1010;i++)insert.run(hash(i),PK)
    await call('entitlement','reserve')
    const lookup=vi.fn(async()=>({isPaid:false,receivedSat:0,externalId:null}))
    expect((await reconcilePayments(h.db,{...provider,getIncomingPayment:lookup},NOW)).checked).toBe(50)
    expect(lookup.mock.calls.flat()).toContain(hash(1))
    const pending:LightningProvider={...provider,getIncomingPayment:async()=>new Promise(()=>{})}
    expect(await reconcilePayments(h.db,pending,NOW,{budgetMs:20,lookupTimeoutMs:5})).toMatchObject({credited:0,paid:0})
    expect(h.sqlite.prepare('SELECT COUNT(*) n FROM payment_reconciliation WHERE resolved_at IS NOT NULL').get()!.n).toBe(0)
  })
  it('recovers unknown terms only once with an archived evidence digest and closes the orphan only upon actual credit',async()=>{
    h.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,created_at,updated_at) VALUES(?,'inbox','base_1y','pending',?,0,0)").run(PK,hash(1))
    external.set(hash(1),`flectos:inbox:${PK}:base_1y`);paid=true
    await reconcilePayments(h.db,provider,NOW)
    expect(h.sqlite.prepare('SELECT resolved_at FROM orphan_payments').get()!.resolved_at).toBeNull()
    const args={hash:hash(1),amountSat:10000,tier:'base_1y',durationSec:YEAR,proofSha256:'e'.repeat(64),now:NOW}
    await expect(recoverInvoiceTerms(h.db,{...args,proofSha256:'unverified'})).rejects.toThrow()
    expect(await recoverInvoiceTerms(h.db,args)).toBe(1)
    expect(await recoverInvoiceTerms(h.db,{...args,amountSat:1})).toBe(0)
    expect(()=>h.sqlite.prepare("UPDATE payment_reconciliation SET terms_proof_sha256=?").run('f'.repeat(64))).toThrow('immutable')
    expect(await reconcilePayments(h.db,provider,NOW)).toMatchObject({credited:1})
    expect(h.sqlite.prepare('SELECT resolved_at FROM orphan_payments').get()!.resolved_at).toBe(NOW)
    expect(h.sqlite.prepare('SELECT paid_until FROM entitlements').get()!.paid_until).toBe(NOW+YEAR)
  })
  it('rejects malformed direct-SQL legacy recovery, including NULL fields',()=>{
    h.sqlite.prepare("INSERT INTO payment_reconciliation(payment_hash,service,pubkey_hex,created_at) VALUES(?,'inbox',?,0)").run(hash(1),PK)
    expect(()=>h.sqlite.prepare("UPDATE payment_reconciliation SET terms_source='recovered_verified',amount_sat=10000,terms_proof_sha256=?").run('e'.repeat(64))).toThrow('immutable')
  })
  it('recognizes a historical credit after another renewal and after deleting the account',async()=>{
    await call('entitlement','reserve');paid=true
    await settleGenericOutcome(h.db,provider,hash(1),NOW)
    await call('entitlement','renew')
    await settleGenericOutcome(h.db,provider,hash(2),NOW+1)
    expect((await settleGenericOutcome(h.db,provider,hash(1),NOW+2)).result).toBe('ignored')
    await cancellaAccount(h.db,undefined,PK,NOW+3)
    expect((await settleGenericOutcome(h.db,provider,hash(1),NOW+4)).result).toBe('ignored')
    expect(h.sqlite.prepare('SELECT * FROM orphan_payments').all()).toHaveLength(0)
    expect(h.sqlite.prepare('SELECT COUNT(*) n FROM payment_reconciliation WHERE credited_at IS NOT NULL AND account_deleted=1').get()!.n).toBe(2)
  })

  it('preserves the original NIP05 duration even if only the catalog duration changes',async()=>{
    await call('nip05','reserve');paid=true
    const tier=NIP05_POLICY.tiers.find(t=>t.id==='1y')!, duration=tier.durationSec
    try {
      tier.durationSec=10
      expect(await settleByPaymentHash(h.db,provider,hash(1),NOW)).toBe('activated')
      expect(h.sqlite.prepare("SELECT expires_at FROM names WHERE name='alice'").get()!.expires_at).toBe(NOW+YEAR)
    } finally {tier.durationSec=duration}
  })
  it('removes names from historical NIP05 credit receipts on deletion without creating false orphans',async()=>{
    await call('nip05','reserve');paid=true
    await settleByPaymentHash(h.db,provider,hash(1),NOW)
    await cancellaAccount(h.db,undefined,PK,NOW+1)
    expect(h.sqlite.prepare('SELECT name FROM nip05_settled_payments').get()!.name).toBe('')
    expect(await settleByPaymentHash(h.db,provider,hash(1),NOW+2)).toBe('ignored')
    expect(h.sqlite.prepare('SELECT * FROM orphan_payments').all()).toHaveLength(0)
  })

  it('does not re-offer a legacy invoice with unverifiable terms to a user who reloads',async()=>{
    h.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,invoice_id,bolt11,reserved_until,created_at,updated_at) VALUES(?,'inbox','base_1y','pending',?,'lnbc-legacy',?,0,0)").run(PK,hash(999),NOW+900)
    expect((await call('entitlement','reserve')).status).toBe(503)
    expect(serial).toBe(0)
    expect(h.sqlite.prepare('SELECT invoice_id FROM entitlements').get()!.invoice_id).toBe(hash(999))
  })

  it('does not create a credit receipt when an active renewal invoice is merely cancelled',async()=>{
    await call('nip05','reserve');paid=true
    await settleByPaymentHash(h.db,provider,hash(1),NOW)
    paid=false;await call('nip05','renew')
    h.sqlite.prepare("UPDATE names SET invoice_id=NULL WHERE name='alice'").run()
    expect(h.sqlite.prepare('SELECT credited_at FROM payment_reconciliation WHERE payment_hash=?').get(hash(2))!.credited_at).toBeNull()
    expect(h.sqlite.prepare('SELECT * FROM nip05_settled_payments WHERE payment_hash=?').get(hash(2))).toBeUndefined()
  })

  it('backfills an exact legacy credit receipt even when invoice_id was cleared before the queue existed',async()=>{
    const legacy=sqliteD1(),dir=new URL('../../migrations/',import.meta.url)
    try {
      for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&!f.startsWith('0024')).sort()) legacy.sqlite.exec(readFileSync(new URL(f,dir),'utf8'))
      legacy.sqlite.prepare("INSERT INTO entitlements(pubkey_hex,service,tier,status,paid_until,payment_ref,created_at,updated_at) VALUES(?,'inbox','base_1y','active',?,?,0,?)").run(PK,NOW+YEAR,hash(1),NOW)
      legacy.sqlite.exec(readFileSync(new URL('0024_invoice_terms.sql',dir),'utf8'))
      expect(legacy.sqlite.prepare('SELECT credited_at,amount_sat,duration_sec,terms_source FROM payment_reconciliation').get()).toMatchObject({credited_at:NOW,amount_sat:null,duration_sec:null,terms_source:'legacy_unknown'})
      legacy.sqlite.prepare('UPDATE entitlements SET payment_ref=?').run(hash(2))
      external.set(hash(1),`flectos:inbox:${PK}:base_1y`);paid=true
      expect((await settleGenericOutcome(legacy.db,provider,hash(1),NOW+1)).result).toBe('ignored')
      expect(legacy.sqlite.prepare('SELECT * FROM orphan_payments').all()).toHaveLength(0)
    } finally {legacy.sqlite.close()}
  })

})
