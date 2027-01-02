import {afterEach,expect,it,vi} from 'vitest'
import {readdirSync,readFileSync} from 'node:fs'
import {sqliteD1} from '../lib/__tests__/sqliteDb'
import {onRequest} from '../blossom/mirror'
vi.mock('../lib/blossom/auth',()=>({verifyBlossomAuth:()=>({ok:true,pubkey:'a'.repeat(64),event:{id:'e'.repeat(64),tags:[['x','c'.repeat(64)]]}})}))
vi.mock('../lib/blossom/stream',()=>({fixedLengthBody:(stream:ReadableStream)=>({readable:stream,drained:Promise.resolve()}),isOverLength:()=>false}))
afterEach(()=>vi.unstubAllGlobals())
it('rejects a missing upstream length without storing an empty generation',async()=>{
 const h=sqliteD1(),dir=new URL('../../migrations/',import.meta.url)
 try{
  for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())h.sqlite.exec(readFileSync(new URL(f,dir),'utf8'))
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('payload')))
  const put=vi.fn().mockResolvedValue({size:0}),bucket={put,head:vi.fn().mockResolvedValue(null)}
  const result=await onRequest({request:new Request('https://example.com/blossom/mirror',{method:'PUT',body:JSON.stringify({url:'https://example.org/file'})}),env:{DB:h.db,BLOSSOM_BUCKET:bucket}} as never)
  expect(result.status).toBe(502);expect(await result.json()).toMatchObject({error:'upstream_length_unknown'})
  expect(put).not.toHaveBeenCalled();expect(h.sqlite.prepare('SELECT * FROM blob_objects').all()).toEqual([])
 }finally{h.sqlite.close()}
})
