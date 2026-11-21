import { afterEach, describe, expect, it } from 'vitest'
import { readdirSync,readFileSync } from 'node:fs'
import { sqliteD1 } from '../../__tests__/sqliteDb'
import { blobUploadAllowance, blobUploadRate, blobFreePoolFull } from '../uploadPolicy'
import { LARGE_BLOB_MIN_BYTES } from '../limits'
import { beginBlobUpload,publishBlobUpload } from '../objects'
import type { Env } from '../../db'
const PK='a'.repeat(64), HASH='c'.repeat(64), NOW=1_800_000_000
const handles: ReturnType<typeof sqliteD1>[]=[]
afterEach(()=>{for(const h of handles.splice(0))h.sqlite.close()})
function fixture(){
 const h=sqliteD1();handles.push(h)
 const dir=new URL('../../../../migrations/',import.meta.url)
 for(const name of readdirSync(dir).filter(n=>n.endsWith('.sql')).sort()) h.sqlite.exec(readFileSync(new URL(name,dir),'utf8'))
 return {...h,env:{DB:h.db,BLOSSOM_RATE_MAX:'1',BLOSSOM_LARGE_RATE_MAX:'1',BLOSSOM_FREE_CAP_BYTES:'100'} as Env}
}
describe('common Blossom policy against production SQL',()=>{
 it('preserves quota lookup and owned upload exemption',async()=>{
  const h=fixture()
  const initial=await blobUploadAllowance(h.db,HASH,PK,NOW)
  expect(initial).toMatchObject({alreadyOwns:false,isFree:true,usage:0,exhausted:false})
  const upload=await beginBlobUpload(h.db,HASH,PK,NOW)
  expect(await publishBlobUpload(h.db,upload,{size:50,type:null,now:NOW,isFree:true})).toBe(true)
  expect(await blobUploadAllowance(h.db,HASH,PK,NOW)).toMatchObject({alreadyOwns:true,exhausted:false})
 })
 it('keeps unknown/small and large rate budgets separate and returns retries',async()=>{
  const h=fixture()
  expect(await blobUploadRate(h.db,h.env,PK,NaN,NOW)).toEqual({ok:true})
  expect(await blobUploadRate(h.db,h.env,PK,1,NOW)).toMatchObject({ok:false,retryAfterSec:3600})
  expect(await blobUploadRate(h.db,h.env,PK,LARGE_BLOB_MIN_BYTES,NOW)).toEqual({ok:true})
  expect(await blobUploadRate(h.db,h.env,PK,LARGE_BLOB_MIN_BYTES,NOW)).toMatchObject({ok:false,retryAfterSec:3600})
 })
 it('preserves direct declared-size check and mirror fullness check explicitly',async()=>{
  const h=fixture()
  h.sqlite.prepare("UPDATE blossom_meta SET v=90 WHERE k='free_bytes'").run()
  expect(await blobFreePoolFull(h.db,h.env,HASH,true,11)).toBe(true)
  expect(await blobFreePoolFull(h.db,h.env,HASH,true)).toBe(false)
  expect(await blobFreePoolFull(h.db,h.env,HASH,false,200)).toBe(false)
  h.sqlite.prepare("UPDATE blossom_meta SET v=100 WHERE k='free_bytes'").run()
  expect(await blobFreePoolFull(h.db,h.env,HASH,true)).toBe(true)
 })
})
