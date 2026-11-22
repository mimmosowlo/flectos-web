import {afterEach,expect,it,vi} from 'vitest'
import {readdirSync,readFileSync} from 'node:fs'
import {sqliteD1} from '../lib/__tests__/sqliteDb'
import {beginBlobUpload,publishBlobUpload} from '../lib/blossom/objects'
import {onRequestPost} from '../api/account/delete'
vi.mock('../lib/nip98',()=>({verifyNip98:async()=>({ok:true,pubkey:'a'.repeat(64),event:{id:'1'.repeat(64)}})}))
const opened:ReturnType<typeof sqliteD1>[]=[]
afterEach(()=>{for(const h of opened.splice(0))h.sqlite.close()})
it.each([false,true])('account response distinguishes logical erasure from pending physical cleanup (blob=%s)',async hasBlob=>{
 const h=sqliteD1();opened.push(h);const dir=new URL('../../migrations/',import.meta.url)
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())h.sqlite.exec(readFileSync(new URL(f,dir),'utf8'))
 if(hasBlob){const upload=await beginBlobUpload(h.db,'c'.repeat(64),'a'.repeat(64),1000);await publishBlobUpload(h.db,upload,{size:50,type:null,now:1000,isFree:true})}
 const result=await onRequestPost({env:{DB:h.db},request:new Request('https://example.com/api/account/delete',{method:'POST',body:JSON.stringify({conferma:'ELIMINA IL MIO ACCOUNT'})})} as never)
 expect(result.status).toBe(hasBlob?202:200)
 const payload=await result.json() as any
 expect(payload.status).toBe(hasBlob?'pending_cleanup':'account_data_removed')
 expect(payload.cancellato.pulizia_fisica).toBe(hasBlob?'pending':'not_needed')
 expect(payload.cancellato.pulizia_fisica_bloccata).toBe(hasBlob)
 if(hasBlob){expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM blob_objects WHERE state='retired'").get()!.n).toBe(1);expect(h.sqlite.prepare('SELECT * FROM blobs').all()).toEqual([])}
})
it('counts an unpublished staging upload as pending physical cleanup',async()=>{
 const h=sqliteD1();opened.push(h);const dir=new URL('../../migrations/',import.meta.url)
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())h.sqlite.exec(readFileSync(new URL(f,dir),'utf8'))
 await beginBlobUpload(h.db,'d'.repeat(64),'a'.repeat(64),1000)
 const result=await onRequestPost({env:{DB:h.db},request:new Request('https://example.com/api/account/delete',{method:'POST',body:JSON.stringify({conferma:'ELIMINA IL MIO ACCOUNT'})})} as never)
 expect(result.status).toBe(202)
 const payload=await result.json() as any
 expect(payload.status).toBe('pending_cleanup')
 expect(payload.cancellato.pulizia_fisica).toBe('pending')
 expect(payload.cancellato.pulizia_fisica_bloccata).toBe(true)
 expect(h.sqlite.prepare("SELECT COUNT(*) AS n FROM blob_objects WHERE state='retired'").get()!.n).toBe(1)
 expect(h.sqlite.prepare('SELECT * FROM blobs').all()).toEqual([])
})
