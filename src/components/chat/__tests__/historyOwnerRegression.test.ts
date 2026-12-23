import { beforeEach, expect, it, vi } from 'vitest'
const {runtime}=vi.hoisted(()=>({runtime:{owner:'A',states:[] as any[],effects:[] as (()=>(()=>void)|void)[],read:vi.fn(),boundary:vi.fn(),listener:null as null|(()=>void)}}))
// Actual shared hook, controlled completions. Browser QA verifies React/DOM;
// these promises exercise identity and navigation races deterministically.
vi.mock('react',()=>({
  useState:(initial:any)=>{const i=runtime.states.length;runtime.states.push(initial);return [initial,(value:any)=>{runtime.states[i]=typeof value==='function'?value(runtime.states[i]):value}]},
  useRef:(value:any)=>({current:value}),useCallback:(fn:any)=>fn,
  useEffect:(fn:()=>void)=>{runtime.effects.push(fn as any)},
}))
vi.mock('../../../lib/db/database',()=>({purgeExpiredMessageHistory:async()=>0,getHistoryMessageId:async(_id:string,wireId:string)=>wireId,getMessageHistoryPage:(...args:any[])=>runtime.read(...args),getConversationHistoryBoundary:(...args:any[])=>runtime.boundary(...args),subscribeMessageHistory:(fn:()=>void)=>{runtime.listener=fn;return()=>{runtime.listener=null}}}))
vi.mock('../../../store/authStore',()=>({useAuthStore:{getState:()=>({publicKey:runtime.owner})}}))
import { useMessageHistory } from '../../../hooks/useMessageHistory'
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
const page=(id:string)=>({messages:[{id}],first:{id,time:1},last:{id,time:1},hasOlder:false,hasNewer:false})
const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve()}
beforeEach(()=>{runtime.owner='A';runtime.states=[];runtime.effects=[];runtime.read.mockReset();runtime.boundary.mockReset().mockResolvedValue(undefined)})
function mount(){const history=useMessageHistory('same-id','A');const cleanups=runtime.effects.map(fn=>fn());return {history,unmount:()=>cleanups.forEach(fn=>fn?.())}}
it('does not publish A history after the owner changes before cleanup',async()=>{
  const waiting=deferred<any>();runtime.read.mockReturnValue(waiting.promise)
  const mounted=mount();runtime.owner='B';waiting.resolve(page('A-private'));await settle()
  expect(runtime.states[0].messages).toEqual([]);expect(runtime.states[2]).toBe(true);mounted.unmount()
})
it('does not publish history after the chat is unmounted',async()=>{
  const waiting=deferred<any>();runtime.read.mockReturnValue(waiting.promise)
  const mounted=mount();mounted.unmount();waiting.resolve(page('old-chat'));await settle()
  expect(runtime.states[0].messages).toEqual([]);expect(runtime.listener).toBeNull()
})
it('a delayed first page cannot replace a newer explicit jump',async()=>{
  const old=deferred<any>(),jump=deferred<any>()
  runtime.read.mockReturnValueOnce(old.promise).mockReturnValueOnce(jump.promise)
  const mounted=mount();void mounted.history.jump('target');await settle()
  jump.resolve(page('target'));await settle();old.resolve(page('old'));await settle()
  expect(runtime.states[0].messages).toEqual([{id:'target'}]);expect(runtime.states[2]).toBe(false);mounted.unmount()
})
it('jumping to a message already in the current page bumps focus without reloading or flashing loading',async()=>{
  const initial={messages:[{id:'m1'},{id:'m2'},{id:'m3'}],first:{id:'m1',time:1},last:{id:'m3',time:3},hasOlder:false,hasNewer:false}
  runtime.read.mockResolvedValueOnce(initial)
  const mounted=mount();await settle()
  expect(runtime.read).toHaveBeenCalledTimes(1)
  const prevRev=runtime.states[4].revision
  await mounted.history.jump('m1')
  expect(runtime.read).toHaveBeenCalledTimes(1)
  expect(runtime.states[2]).toBe(false)
  expect(runtime.states[4]).toEqual({key:'m1',revision:prevRev+1})
  mounted.unmount()
})
it('jumping to a message outside the current page preserves mounted list without flashing loading',async()=>{
  const initial={messages:[{id:'m2'},{id:'m3'}],first:{id:'m2',time:2},last:{id:'m3',time:3},hasOlder:true,hasNewer:false}
  const older=deferred<any>()
  runtime.read.mockResolvedValueOnce(initial).mockReturnValueOnce(older.promise)
  const mounted=mount();await settle()
  const jumpPromise=mounted.history.jump('m0')
  await Promise.resolve()
  // Lista rimane montata durante il salto a pagina storica (niente loading=true).
  expect(runtime.states[2]).toBe(false)
  older.resolve(page('m0'))
  await jumpPromise
  expect(runtime.states[0].messages).toEqual([{id:'m0'}])
  expect(runtime.states[4].key).toBe('m0')
  mounted.unmount()
})
it('initial open of latest page leaves focus.key undefined so VirtualHistory pins to bottom',async()=>{
  const initial={messages:[{id:'m1'},{id:'m2'},{id:'m3'}],first:{id:'m1',time:1},last:{id:'m3',time:3},hasOlder:true,hasNewer:false}
  runtime.read.mockResolvedValueOnce(initial)
  const mounted=mount();await settle()
  expect(runtime.states[4].key).toBeUndefined()
  expect(runtime.states[4].revision).toBe(1)
  mounted.unmount()
})
it('navigate latest when !hasNewer fast-paths without extra DB read and resets focus.key to undefined',async()=>{
  const initial={messages:[{id:'m1'},{id:'m2'},{id:'m3'}],first:{id:'m1',time:1},last:{id:'m3',time:3},hasOlder:true,hasNewer:false}
  runtime.read.mockResolvedValueOnce(initial)
  const mounted=mount();await settle()
  await mounted.history.jump('m1')
  expect(runtime.states[4].key).toBe('m1')
  const prevRev=runtime.states[4].revision
  mounted.history.setFollowing(false)
  mounted.history.navigate('latest')
  await settle()
  expect(runtime.read).toHaveBeenCalledTimes(1)
  expect(runtime.states[4]).toEqual({revision:prevRev+1})
  expect(runtime.states[4].key).toBeUndefined()
  // Refresh after navigate('latest') must query latest ({}), not the stale aroundId.
  runtime.read.mockResolvedValueOnce(initial)
  runtime.listener?.()
  await new Promise(r=>setTimeout(r,60))
  expect(runtime.read).toHaveBeenCalledTimes(2)
  expect(runtime.read).toHaveBeenLastCalledWith('same-id',{})
  mounted.unmount()
})
it('navigate latest when hasNewer reloads latest page with focus.key undefined',async()=>{
  const olderPage={messages:[{id:'m1'},{id:'m2'}],first:{id:'m1',time:1},last:{id:'m2',time:2},hasOlder:true,hasNewer:true}
  const latestPage={messages:[{id:'m2'},{id:'m3'}],first:{id:'m2',time:2},last:{id:'m3',time:3},hasOlder:true,hasNewer:false}
  runtime.read.mockResolvedValueOnce(olderPage).mockResolvedValueOnce(latestPage)
  const mounted=mount();await settle()
  expect(runtime.read).toHaveBeenCalledTimes(1)
  mounted.history.navigate('latest')
  await settle()
  expect(runtime.read).toHaveBeenCalledTimes(2)
  expect(runtime.read).toHaveBeenLastCalledWith('same-id',{})
  expect(runtime.states[0].messages).toEqual([{id:'m2'},{id:'m3'}])
  expect(runtime.states[4].key).toBeUndefined()
  mounted.unmount()
})
