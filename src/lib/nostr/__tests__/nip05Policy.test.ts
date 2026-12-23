import { afterEach,describe,expect,it,vi } from 'vitest'
import { NIP05_POLICY } from '../../../../shared/nip05Policy'
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.resetModules()})
function globals(){
 vi.stubGlobal('location',{origin:'https://test.invalid'})
 const values=new Map<string,string>()
 vi.stubGlobal('localStorage',{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)})
 return values
}
describe('policy loading and recognizable fallbacks',()=>{
 it('fetches policy, validates it and uses the cache only when refresh fails',async()=>{
  globals();const {loadNip05Policy}=await import('../nip05Policy')
  const changed=structuredClone(NIP05_POLICY);changed.version='online';changed.tiers[0].priceSat=2700
  const first=await loadNip05Policy(vi.fn(async()=>new Response(JSON.stringify(changed))) as typeof fetch)
  expect(first).toEqual({policy:changed,source:'network'})
  const failed=await loadNip05Policy(vi.fn(async()=>{throw new Error('offline')}) as typeof fetch)
  expect(failed).toEqual({policy:changed,source:'cache'})
 })
 it('uses explicitly marked embedded values for corrupt cache or unsupported remote schema',async()=>{
  const storage=globals();storage.set('flectos.nip05.policy.v1','broken')
  const {loadNip05Policy}=await import('../nip05Policy')
  const value=await loadNip05Policy(vi.fn(async()=>new Response('{"schemaVersion":999}')) as typeof fetch)
  expect(value).toEqual({policy:NIP05_POLICY,source:'embedded'})
 })
 it('a late previous refresh cannot overwrite the cache of a newer request',async()=>{
  globals();const {loadNip05Policy}=await import('../nip05Policy')
  let release!: (r:Response)=>void
  const old=loadNip05Policy(vi.fn(()=>new Promise<Response>(r=>{release=r})) as typeof fetch)
  const newer=structuredClone(NIP05_POLICY);newer.version='newer'
  await loadNip05Policy(vi.fn(async()=>new Response(JSON.stringify(newer))) as typeof fetch)
  release(new Response(JSON.stringify(NIP05_POLICY)));await old
  const fallback=await loadNip05Policy(vi.fn(async()=>{throw new Error('offline')}) as typeof fetch)
  expect(fallback.policy.version).toBe('newer')
 })
 it('an unresponsive request reaches a marked fallback after its finite timeout',async()=>{
  globals();vi.useFakeTimers();const {loadNip05Policy}=await import('../nip05Policy')
  const request=loadNip05Policy(vi.fn((_url: RequestInfo | URL, options?: RequestInit)=>new Promise<Response>((_resolve,reject)=>{
   options?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})
  })) as typeof fetch)
  await vi.advanceTimersByTimeAsync(5000)
  expect((await request).source).toBe('embedded')
 })
 it('failed/malformed name lookups are errors, never evidence of availability',async()=>{
  globals();vi.stubGlobal('fetch',vi.fn(async()=>new Response('offline',{status:503})))
  const {lookupActiveName}=await import('../nip05Register')
  await expect(lookupActiveName('alice')).rejects.toThrow('lookup 503')
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}')))
  await expect(lookupActiveName('alice')).rejects.toThrow('Malformed')
 })
})
