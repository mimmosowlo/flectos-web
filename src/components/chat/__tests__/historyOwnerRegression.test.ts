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
