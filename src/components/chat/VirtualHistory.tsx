import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

const ESTIMATE=90, OVERSCAN=600, RESIZE_BOTTOM_TOLERANCE_PX=80
const MAX_BOTTOM_PIN_PASSES=6
const origin=(container:HTMLElement,scroll:HTMLElement)=>container.getBoundingClientRect().top-scroll.getBoundingClientRect().top+scroll.scrollTop

export function computeSliceRange(
  offsets: readonly number[],
  itemHeights: readonly number[],
  total: number,
  viewportTop: number,
  viewportHeight: number,
  overscan = OVERSCAN,
): { start: number; end: number } {
  if (offsets.length === 0) return { start: 0, end: 0 }
  const viewTop = Math.max(0, Math.min(viewportTop, Math.max(0, total - viewportHeight)))
  let start = 0
  while (start < offsets.length && offsets[start] + itemHeights[start] < viewTop - overscan) start++
  if (start >= offsets.length) start = offsets.length - 1
  let end = start
  while (end < offsets.length && offsets[end] < viewTop + viewportHeight + overscan) end++
  if (end <= start) end = Math.min(offsets.length, start + 1)
  return { start, end }
}

export function computeHeightDeltaCorrection(params: {
  measured: number
  hadMeasured: boolean
  previousHeight: number
  cameFromTopSpacer: boolean
  elementBottom: number
  scrollTopEdge: number
}): number {
  if (params.measured <= 0 || Math.abs(params.previousHeight - params.measured) < 0.5) return 0
  if (!params.hadMeasured && !params.cameFromTopSpacer) return 0
  const delta = params.measured - params.previousHeight
  if (params.elementBottom - delta <= params.scrollTopEdge + 1) return delta
  return 0
}

export function shouldPinBottomAfterResize(params: {
  explicitTarget: boolean
  pendingBottomPin: boolean
  followBottom: boolean
  keepBottomOnResize: boolean
  fromBottomAfter: number
  totalDelta: number
  tolerancePx?: number
}): boolean {
  if (params.explicitTarget) return false
  if (params.pendingBottomPin || params.followBottom) return true
  if (!params.keepBottomOnResize) return false
  const tol = params.tolerancePx ?? RESIZE_BOTTOM_TOLERANCE_PX
  return Math.min(params.fromBottomAfter, params.fromBottomAfter - params.totalDelta) <= tol
}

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
  const keys=items.map(item=>item.key)
  const keysSig=keys.join('\0')
  const offsets:number[]=[]
  const itemHeights:number[]=[]
  let total=0
  for (const item of items) {
    const h=heights.current.get(item.key) ?? ESTIMATE
    offsets.push(total)
    itemHeights.push(h)
    total+=h
  }
  const {start,end}=computeSliceRange(offsets,itemHeights,total,viewport.top,viewport.height)
  const state=useRef({items,offsets,start,total}); state.current={items,offsets,start,total}
  const follow=useRef(followBottom); follow.current=followBottom
  const keepOnResize=useRef(keepBottomOnResize ?? followBottom); keepOnResize.current=keepBottomOnResize ?? followBottom
  const pendingFocusKeyRef=useRef<string|null>(null)
  const pendingBottomPinRef=useRef(false)
  const pendingBottomPassesRef=useRef(0)
  const explicitTargetRef=useRef(false)
  const previous=useRef<{keys:string[];keysSig:string;offsets:number[];focus:number}>()
  const prevSliceRef=useRef<{start:number;focus:number;keysSig:string}>({start:0,focus:-1,keysSig:''})

  useLayoutEffect(()=> {
    const scroll=scrollRef.current,container=root.current,old=previous.current
    if(scroll && container && old && old.focus===focus.revision && old.keysSig!==keysSig) {
      if (
        (pendingBottomPinRef.current || (follow.current && !explicitTargetRef.current)) &&
        old.keys[old.keys.length-1]!==keys[keys.length-1]
      ) {
        pendingBottomPinRef.current=true
        pendingBottomPassesRef.current=0
        scroll.scrollTop=scroll.scrollHeight
        const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
        setViewport(v=>Math.abs(v.top-nextTop)<0.5 ? v : {...v,top:nextTop})
      } else {
        const top=scroll.scrollTop-origin(container,scroll)
        let anchor=old.offsets.findIndex((offset,index)=>offset+(old.offsets[index+1]-offset || ESTIMATE)>top)
        if(anchor<0) anchor=old.keys.length-1
        const next=keys.indexOf(old.keys[anchor])
        if(next>=0) {
          const delta=offsets[next]-old.offsets[anchor]
          if(delta!==0) scroll.scrollTop+=delta
          const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
          setViewport(v=>Math.abs(v.top-nextTop)<0.5 ? v : {...v,top:nextTop})
        }
      }
    }
    previous.current={keys,keysSig,offsets,focus:focus.revision}
  })

  useLayoutEffect(()=> {
    const scroll=scrollRef.current,container=root.current
    if (!scroll || !container) return
    let lastClientHeight = scroll.clientHeight
    let wasAtBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= RESIZE_BOTTOM_TOLERANCE_PX
    let pinRaf: number | null = null
    const update=()=>{
      if (scroll.clientHeight <= 0) return
      const nextTop = Math.max(0,scroll.scrollTop-origin(container,scroll))
      const nextHeight = scroll.clientHeight
      setViewport(v=>Math.abs(v.top-nextTop)<0.5 && v.height===nextHeight ? v : {top:nextTop,height:nextHeight,revision:v.revision})
    }
    const pinToBottom = () => {
      scroll.scrollTop = scroll.scrollHeight
      if (pinRaf !== null) cancelAnimationFrame(pinRaf)
      pinRaf = requestAnimationFrame(() => {
        pinRaf = null
        if (!explicitTargetRef.current && wasAtBottom && (follow.current || keepOnResize.current)) {
          scroll.scrollTop = scroll.scrollHeight
        }
      })
    }
    const onResize=()=>{
      const nextHeight = scroll.clientHeight
      if (nextHeight <= 0) return
      if (nextHeight !== lastClientHeight) {
        const prevFromBottom = scroll.scrollHeight - scroll.scrollTop - lastClientHeight
        const anchoredBottom = !explicitTargetRef.current && (follow.current || (keepOnResize.current && (wasAtBottom || prevFromBottom <= RESIZE_BOTTOM_TOLERANCE_PX)))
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
      if (scroll.clientHeight <= 0) return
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
    if (focus.key) {
      explicitTargetRef.current=true
      pendingBottomPinRef.current=false
      const existingEl=findItemEl(container,focus.key)
      if (existingEl) {
        pendingFocusKeyRef.current=null
        centerElement(scroll,existingEl)
      } else {
        pendingFocusKeyRef.current=focus.key
        scroll.scrollTop=Math.max(0,origin(container,scroll)+offsets[index]-scroll.clientHeight/2)
      }
    } else {
      explicitTargetRef.current=false
      pendingFocusKeyRef.current=null
      pendingBottomPinRef.current=true
      pendingBottomPassesRef.current=0
      scroll.scrollTop=scroll.scrollHeight
    }
    if (scroll.clientHeight>0) {
      const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
      setViewport(v=>({...v,top:nextTop,height:scroll.clientHeight}))
    }
  },[focus.revision]) // explicit navigation only, never a live arrival

  useLayoutEffect(()=> {
    const container=root.current,scroll=scrollRef.current
    if (!container || !scroll) return
    const prevSlice=prevSliceRef.current
    const sameList=prevSlice.focus===focus.revision && prevSlice.keysSig===keysSig
    const movedUpIntoDom=sameList && start<prevSlice.start
    prevSliceRef.current={start,focus:focus.revision,keysSig}

    const nodes=container.querySelectorAll<HTMLElement>('[data-history-key]')
    let syncCorrection=0,syncTotalDelta=0,syncChanged=false
    if (scroll.clientHeight>0) {
      const scrollTopEdge=scroll.getBoundingClientRect().top
      const s=state.current
      for (const el of nodes) {
        const key=el.dataset.historyKey!
        const measured=el.getBoundingClientRect().height
        if (measured<=0) continue
        const hadMeasured=heights.current.has(key)
        const old=heights.current.get(key) ?? ESTIMATE
        if (Math.abs(old-measured)<0.5) continue
        const index=s.items.findIndex(i=>i.key===key)
        const cameFromTopSpacer=!hadMeasured && movedUpIntoDom && index>=0 && index<prevSlice.start
        syncCorrection+=computeHeightDeltaCorrection({
          measured,
          hadMeasured,
          previousHeight:old,
          cameFromTopSpacer,
          elementBottom:el.getBoundingClientRect().bottom,
          scrollTopEdge,
        })
        syncTotalDelta+=measured-old
        heights.current.set(key,measured)
        syncChanged=true
      }
    }

    const pendingKey=pendingFocusKeyRef.current
    if (pendingKey) {
      const el=findItemEl(container,pendingKey)
      if (el) {
        pendingFocusKeyRef.current=null
        centerElement(scroll,el)
        if (scroll.clientHeight>0) {
          const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
          setViewport(v=>({top:nextTop,height:scroll.clientHeight,revision:syncChanged ? v.revision+1 : v.revision}))
        }
      }
    } else if (pendingBottomPinRef.current && scroll.clientHeight>0) {
      scroll.scrollTop=scroll.scrollHeight
      const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
      if ((syncChanged || end<items.length) && pendingBottomPassesRef.current<MAX_BOTTOM_PIN_PASSES) {
        pendingBottomPassesRef.current++
        setViewport(v=>({top:nextTop,height:scroll.clientHeight,revision:v.revision+1}))
      } else {
        pendingBottomPinRef.current=false
        setViewport(v=>(syncChanged || Math.abs(v.top-nextTop)>=0.5 || v.height!==scroll.clientHeight)
          ? {top:nextTop,height:scroll.clientHeight,revision:syncChanged ? v.revision+1 : v.revision}
          : v)
      }
    } else if (syncChanged && scroll.clientHeight>0) {
      const fromBottomAfter=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight
      if (shouldPinBottomAfterResize({
        explicitTarget:explicitTargetRef.current,
        pendingBottomPin:false,
        followBottom:Boolean(follow.current),
        keepBottomOnResize:Boolean(keepOnResize.current),
        fromBottomAfter,
        totalDelta:syncTotalDelta,
      })) {
        scroll.scrollTop=scroll.scrollHeight
      } else if (syncCorrection) {
        scroll.scrollTop+=syncCorrection
      }
      const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
      setViewport(v=>({...v,top:nextTop,revision:v.revision+1}))
    }

    const observer=new ResizeObserver(entries=> {
      if (scroll.clientHeight<=0) return
      let correction=0,totalDelta=0,changed=false
      const topEdge=scroll.getBoundingClientRect().top
      for (const entry of entries) {
        const el=entry.target as HTMLElement,key=el.dataset.historyKey!
        const measured=el.getBoundingClientRect().height
        if (measured<=0) continue
        const hadMeasured=heights.current.has(key)
        const old=heights.current.get(key) ?? ESTIMATE
        if (Math.abs(old-measured)<0.5) continue
        correction+=computeHeightDeltaCorrection({
          measured,
          hadMeasured,
          previousHeight:old,
          cameFromTopSpacer:false,
          elementBottom:el.getBoundingClientRect().bottom,
          scrollTopEdge:topEdge,
        })
        totalDelta+=measured-old
        heights.current.set(key,measured)
        changed=true
      }
      if (!changed) return
      const fromBottomAfter=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight
      if (shouldPinBottomAfterResize({
        explicitTarget:explicitTargetRef.current,
        pendingBottomPin:pendingBottomPinRef.current,
        followBottom:Boolean(follow.current),
        keepBottomOnResize:Boolean(keepOnResize.current),
        fromBottomAfter,
        totalDelta,
      })) {
        scroll.scrollTop=scroll.scrollHeight
      } else if (correction) {
        scroll.scrollTop+=correction
      }
      const nextTop=Math.max(0,scroll.scrollTop-origin(container,scroll))
      setViewport(v=>({top:nextTop,height:scroll.clientHeight,revision:v.revision+1}))
    })
    for (const el of nodes) observer.observe(el)
    // Only current page measurements survive navigation; memory stays bounded.
    const keySet=new Set(items.map(i=>i.key))
    for (const key of heights.current.keys()) if (!keySet.has(key)) heights.current.delete(key)
    return ()=>observer.disconnect()
  },[items,start,end,scrollRef,focus.revision])
  const bottom=end<items.length ? total-offsets[end] : 0
  return <div ref={root} data-history-total={items.length}>
    <div style={{height:offsets[start] ?? total}} aria-hidden="true" />
    {items.slice(start,end).map(item=><div key={item.key} data-history-key={item.key} style={{display:'flow-root'}}>{item.node}</div>)}
    <div style={{height:bottom}} aria-hidden="true" />
  </div>
}
