import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

const ESTIMATE=90, OVERSCAN=600, RESIZE_BOTTOM_TOLERANCE_PX=80
const origin=(container:HTMLElement,scroll:HTMLElement)=>container.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop
/** Variable-height, bounded viewport. A resize above the visible anchor adjusts
 * scrollTop by its delta, including images that finish loading later.
 */
export function VirtualHistory({items,scrollRef,focus,followBottom,keepBottomOnResize}: {
  items:{key:string;node:ReactNode}[];scrollRef:RefObject<HTMLDivElement>
  focus:{key?:string;revision:number}
  /** In fondo e in coda alla conversazione: una bolla che cresce (immagine
   * caricata, altezza misurata) non deve staccare la vista dall'ultimo messaggio. */
  followBottom?:boolean
  /** Consente alla lista di accompagnare l'apertura/chiusura della tastiera
   * mobile quando l'utente era già in fondo, anche se `followBottom` è
   * temporaneamente spento (es. prima apertura con pochi non-letti già visibili). */
  keepBottomOnResize?:boolean
}) {
  const root=useRef<HTMLDivElement>(null)
  const heights=useRef(new Map<string,number>())
  const [viewport,setViewport]=useState({top:0,height:700,revision:0})
  const offsets:number[]=[];let total=0
  for (const item of items) {offsets.push(total);total+=heights.current.get(item.key) ?? ESTIMATE}
  let start=0,end=items.length
  while (start<items.length && offsets[start]+(heights.current.get(items[start].key) ?? ESTIMATE)<viewport.top-OVERSCAN) start++
  end=start
  while (end<items.length && offsets[end]<viewport.top+viewport.height+OVERSCAN) end++
  const state=useRef({items,offsets,start,total}); state.current={items,offsets,start,total}
  const follow=useRef(followBottom); follow.current=followBottom
  const keepOnResize=useRef(keepBottomOnResize ?? followBottom); keepOnResize.current=keepBottomOnResize ?? followBottom
  const pendingFocusKeyRef=useRef<string|null>(null)
  const explicitTargetRef=useRef(false)
  const previous=useRef<{keys:string[];offsets:number[];focus:number}>()
  useLayoutEffect(()=> {
    const scroll=scrollRef.current,container=root.current,old=previous.current
    const keys=items.map(item=>item.key)
    if(scroll && container && old && old.focus===focus.revision && old.keys.join('\0')!==keys.join('\0')) {
      const top=scroll.scrollTop-origin(container,scroll)
      let anchor=old.offsets.findIndex((offset,index)=>offset+(old.offsets[index+1]-offset || ESTIMATE)>top)
      if(anchor<0) anchor=old.keys.length-1
      const next=keys.indexOf(old.keys[anchor])
      if(next>=0) {
        scroll.scrollTop+=offsets[next]-old.offsets[anchor]
        setViewport(v=>({...v,top:Math.max(0,scroll.scrollTop-origin(container,scroll))}))
      }
    }
    previous.current={keys,offsets,focus:focus.revision}
  })

  useLayoutEffect(()=> {
    const scroll=scrollRef.current,container=root.current
    if (!scroll || !container) return
    let lastClientHeight = scroll.clientHeight
    let wasAtBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= RESIZE_BOTTOM_TOLERANCE_PX
    let pinRaf: number | null = null
    const update=()=>setViewport(v=>({top:Math.max(0,scroll.scrollTop-origin(container,scroll)),height:scroll.clientHeight,revision:v.revision}))
    const pinToBottom = () => {
      scroll.scrollTop = scroll.scrollHeight
      if (pinRaf !== null) cancelAnimationFrame(pinRaf)
      pinRaf = requestAnimationFrame(() => {
        pinRaf = null
        if (wasAtBottom && (follow.current || keepOnResize.current)) {
          scroll.scrollTop = scroll.scrollHeight
        }
      })
    }
    const onResize=()=>{
      const nextHeight = scroll.clientHeight
      if (nextHeight !== lastClientHeight) {
        const prevFromBottom = scroll.scrollHeight - scroll.scrollTop - lastClientHeight
        const anchoredBottom = follow.current || (keepOnResize.current && (wasAtBottom || prevFromBottom <= RESIZE_BOTTOM_TOLERANCE_PX))
        lastClientHeight = nextHeight
        if (anchoredBottom) {
          wasAtBottom = true
          pinToBottom()
        } else {
          wasAtBottom = scroll.scrollHeight - scroll.scrollTop - nextHeight <= RESIZE_BOTTOM_TOLERANCE_PX
        }
      }
      update()
    }
    const onScroll=()=>{
      if (scroll.clientHeight !== lastClientHeight) {
        onResize()
        return
      }
      wasAtBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= RESIZE_BOTTOM_TOLERANCE_PX
      if (wasAtBottom && !pendingFocusKeyRef.current) explicitTargetRef.current = false
      update()
    }
    scroll.addEventListener('scroll',onScroll,{passive:true})
    const resize=new ResizeObserver(onResize);resize.observe(scroll);update()
    return ()=>{
      if (pinRaf !== null) cancelAnimationFrame(pinRaf)
      scroll.removeEventListener('scroll',onScroll)
      resize.disconnect()
    }
  },[scrollRef])
  const findItemEl=(container:HTMLElement,key:string):HTMLElement|null=>{
    for (const child of container.children) {
      if ((child as HTMLElement).dataset?.historyKey===key) return child as HTMLElement
    }
    return null
  }
  const centerElement=(scroll:HTMLElement,el:HTMLElement)=>{
    const elTop=el.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop
    const targetTop=elTop-scroll.clientHeight/2+el.offsetHeight/2
    scroll.scrollTop=Math.max(0,targetTop)
  }

  useLayoutEffect(()=> {
    const scroll=scrollRef.current,container=root.current
    if (!scroll || !container || !items.length) return
    const index=focus.key ? items.findIndex(i=>i.key===focus.key) : items.length-1
    if (index<0) return
    explicitTargetRef.current=Boolean(focus.key)
    if (focus.key) {
      const existingEl=findItemEl(container,focus.key)
      if (existingEl) {
        pendingFocusKeyRef.current=null
        centerElement(scroll,existingEl)
      } else {
        pendingFocusKeyRef.current=focus.key
        scroll.scrollTop=Math.max(0,origin(container,scroll)+offsets[index]-scroll.clientHeight/2)
      }
    } else {
      pendingFocusKeyRef.current=null
      // L'ultimo messaggio va in fondo allo schermo, non a meta'.
      scroll.scrollTop=index===items.length-1 ? scroll.scrollHeight
        : Math.max(0,origin(container,scroll)+offsets[index]-scroll.clientHeight/2)
    }
    setViewport(v=>({...v,top:Math.max(0,scroll.scrollTop-origin(container,scroll)),height:scroll.clientHeight}))
  },[focus.revision]) // explicit navigation only, never a live arrival

  // Se il target di un salto era fuori dalla finestra virtualizzata, appena il
  // suo nodo entra nel DOM lo centriamo con precisione reale (non stimata).
  useLayoutEffect(()=> {
    const key=pendingFocusKeyRef.current
    const scroll=scrollRef.current,container=root.current
    if (!key || !scroll || !container) return
    const el=findItemEl(container,key)
    if (!el) return
    pendingFocusKeyRef.current=null
    centerElement(scroll,el)
    setViewport(v=>({...v,top:Math.max(0,scroll.scrollTop-origin(container,scroll)),height:scroll.clientHeight}))
  },[items,start,end,scrollRef])

  useLayoutEffect(()=> {
    const container=root.current,scroll=scrollRef.current
    if (!container || !scroll) return
    const observer=new ResizeObserver(entries=> {
      let correction=0,changed=false
      const s=state.current
      for (const entry of entries) {
        const el=entry.target as HTMLElement,key=el.dataset.historyKey!
        const measured=el.getBoundingClientRect().height
        const old=heights.current.get(key) ?? ESTIMATE
        if (Math.abs(old-measured)<0.5) continue
        const index=s.items.findIndex(i=>i.key===key)
        if (index>=0 && s.offsets[index]+old<scroll.scrollTop-origin(container,scroll)) correction+=measured-old
        heights.current.set(key,measured);changed=true
      }
      if (follow.current && !explicitTargetRef.current && changed) scroll.scrollTop=scroll.scrollHeight
      else if (correction) scroll.scrollTop+=correction
      if (changed) setViewport(v=>({...v,revision:v.revision+1}))
    })
    for (const el of container.querySelectorAll('[data-history-key]')) observer.observe(el)
    // Only current page measurements survive navigation; memory stays bounded.
    const keys=new Set(items.map(i=>i.key))
    for (const key of heights.current.keys()) if (!keys.has(key)) heights.current.delete(key)
    return ()=>observer.disconnect()
  },[items,start,end,scrollRef])
  const bottom=end<items.length ? total-offsets[end] : 0
  return <div ref={root} data-history-total={items.length}>
    <div style={{height:offsets[start] ?? total}} aria-hidden="true" />
    {items.slice(start,end).map(item=><div key={item.key} data-history-key={item.key} style={{display:'flow-root'}}>{item.node}</div>)}
    <div style={{height:bottom}} aria-hidden="true" />
  </div>
}
