import { describe,it,expect,vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { sqliteD1 } from '../../__tests__/sqliteDb'
import { paymentWebhook } from '../webhook'
import type { SettleResult } from '../../settle'

describe('common webhook trigger contract',()=>{
 it('validates unknown body fields before budget and forwards lowercase hash to the chosen settlement',async()=>{
  const h=sqliteD1();h.sqlite.exec(readFileSync(new URL('../../../../migrations/0013_rate_limits.sql',import.meta.url),'utf8'))
  try{
   const settle=vi.fn(async():Promise<SettleResult>=>'renewed')
   const handler=paymentWebhook('a',settle)
   const env={DB:h.db,PHOENIXD_URL:'https://node.test',PHOENIXD_PASSWORD:'pw'}
   const call=async(body:unknown)=>await handler({env,request:new Request('https://test/webhook',{method:'POST',headers:{'CF-Connecting-IP':'203.0.113.1'},body:JSON.stringify(body)})} as never) as Response
   for(const body of [{paymentHash:123},{paymentHash:[]},{paymentHash:{}},{paymentHash:'bad'}]){
    const r=await call(body);expect(r.status).toBe(400);expect(await r.json()).toEqual({error:'bad_payment_hash'})
   }
   expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM rate_limit_log').get()!.n).toBe(0)
   expect(settle).not.toHaveBeenCalled()
   const hash='A'.repeat(64), r=await call({payment_hash:hash})
   expect(await r.json()).toEqual({ok:true,result:'renewed'})
   expect(settle.mock.calls[0][2]).toBe(hash.toLowerCase())
  }finally{h.sqlite.close()}
 })
})
