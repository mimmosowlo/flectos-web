import { useCallback, useEffect, useRef, useState } from 'react'
import { purgeExpiredMessageHistory, getConversationHistoryBoundary, getHistoryMessageId, getMessageHistoryPage, subscribeMessageHistory } from '../lib/db/database'
import type { ConversationMeta, HistoryPage, HistoryQuery } from '../lib/db/messageHistory'
import { useAuthStore } from '../store/authStore'

const empty: HistoryPage={messages:[],hasOlder:false,hasNewer:false}
/** One bounded page, scoped to identity. Refreshes serialize and coalesce;
 * reading an older page never silently replaces it with the live tail.
 */
export function useMessageHistory(id: string, owner: string|null, initialUnread=0, firstOpen=false, target?: string|null) {
  const [page,setPage]=useState<HistoryPage>(empty)
  const [boundary,setBoundary]=useState<ConversationMeta>()
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState(false)
  const [focus,setFocus]=useState<{key?:string;revision:number}>({revision:0})
  const context=useRef({id,owner,generation:0,query:{} as HistoryQuery,loading:false,pending:false,active:true,page:empty})
  const current=context.current
  const run=useCallback(async (query: HistoryQuery, navigate=false) => {
    const c=context.current
    if (!c.active || c.id!==id || c.owner!==owner) return
    if (c.loading && !navigate) {c.pending=true;return}
    const token=++c.generation
    c.query=query; c.loading=true
    // Mostra lo spinner (che smonta la lista virtuale) SOLO al caricamento
    // iniziale senza messaggi; durante un salto in-chat manteniamo la lista
    // montata e le altezze misurate per uno scorrimento immediato senza flash.
    if (navigate && c.page.messages.length===0) setLoading(true)
    const valid=()=>c.active && context.current===c && token===c.generation && useAuthStore.getState().publicKey===owner
    try {
      const [next,meta]=await Promise.all([getMessageHistoryPage(id,query),getConversationHistoryBoundary(id,initialUnread)])
      if (!valid()) return
      c.page=next; setPage(next); setBoundary(meta); setError(false)
      if (navigate) setFocus(f=>({key:query.aroundId ?? (query.before ? next.last?.id : query.after ? next.first?.id : undefined),revision:f.revision+1}))
    } catch (err) {
      if (valid() && (err as Error).name!=='AbortError') setError(true)
    } finally {
      if (valid()) {c.loading=false;setLoading(false)}
    }
  },[id,owner])
  useEffect(()=> {
    current.active=false; current.generation++
    const c={id,owner,generation:0,query:{} as HistoryQuery,loading:false,pending:false,active:true,page:empty}
    context.current=c;setPage(empty);setBoundary(undefined);setLoading(true);setError(false)
    let timer: ReturnType<typeof setTimeout>|undefined
    let disposed=false
    const refresh=()=> {
      clearTimeout(timer)
      timer=setTimeout(async()=> {
        if (disposed) return
        if (c.loading) {refresh();return}
        c.pending=false;await run(c.query)
        if (c.pending) refresh()
      },40)
    }
    const unsubscribe=subscribeMessageHistory(refresh)
    const expire=()=>{if(c.active)void purgeExpiredMessageHistory(owner ?? undefined).catch(()=>{})}
    const expiryTimer=setInterval(expire,30_000)
    void (async()=> {
      await purgeExpiredMessageHistory(owner ?? undefined)
      let aroundId=target ?? undefined
      if (!aroundId && firstOpen && initialUnread>0) aroundId=(await getConversationHistoryBoundary(id,initialUnread))?.firstUnreadId
      if (!disposed) await run(aroundId ? {aroundId} : {},true)
    })().catch(()=> {if (!disposed) {setError(true);setLoading(false)}})
    return ()=>{disposed=true;c.active=false;c.generation++;clearTimeout(timer);clearInterval(expiryTimer);unsubscribe()}
  },[id,owner]) // initial landing is captured once; explicit search changes handled below
  useEffect(()=> {if (target) void run({aroundId:target},true)},[target,run])
  const navigate=(direction:'older'|'newer'|'latest')=> {
    const c=context.current,p=c.page
    if (direction==='latest' && !p.hasNewer && c.active && useAuthStore.getState().publicKey===owner) {
      c.query={}
      setFocus(f=>({revision:f.revision+1}))
      return
    }
    void run(direction==='older' ? {before:p.first} : direction==='newer' ? {after:p.last} : {},true)
  }
  /** Scorrimento continuo: sposta la finestra di mezza pagina verso un bordo,
   * centrandola sul primo (o ultimo) messaggio visibile. Meta' dei messaggi
   * restano in pagina, quindi VirtualHistory ritrova il messaggio sotto gli
   * occhi e la vista non salta. Nessun cambio di focus: e' l'utente a scorrere.
   */
  const extend=(direction:'older'|'newer')=> {
    const c=context.current,p=c.page
    if (c.loading || (direction==='older' ? !p.hasOlder || !p.first : !p.hasNewer || !p.last)) return
    void run({aroundId:(direction==='older' ? p.first : p.last)!.id})
  }
  const setFollowing=(following: boolean)=> {
    const c=context.current
    if (following && !c.page.hasNewer) c.query={}
    else if (!following && !c.query.aroundId && c.page.messages.length) {
      c.query={aroundId:c.page.messages[Math.floor(c.page.messages.length/2)].id}
    }
  }
  const selected=context.current.id===id && context.current.owner===owner
  return {page:selected?page:empty,boundary:selected?boundary:undefined,loading:!selected||loading,error:selected&&error,focus,navigate,extend,setFollowing,
    jump:async(wireId:string)=> {
      const c=context.current
      // Percorso veloce: se il messaggio è già nella finestra caricata, centra
      // direttamente senza ricaricare la pagina dal DB né smontare la lista.
      const inPage=c.page.messages.find(m=>m.id===wireId || m.rumorId===wireId)
      if (inPage && c.active && useAuthStore.getState().publicKey===owner) {
        setFocus(f=>({key:inPage.id,revision:f.revision+1}))
        return
      }
      try {
        const messageId=await getHistoryMessageId(id,wireId)
        if (context.current!==c || !c.active || useAuthStore.getState().publicKey!==owner) return
        if(messageId) await run({aroundId:messageId},true)
        else setError(true)
      } catch {if(context.current===c && c.active && useAuthStore.getState().publicKey===owner)setError(true)}
    },retry:()=>void run(context.current.query,true)}
}
