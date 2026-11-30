import {createLotFurnitureProxy} from './lotFurnitureProxy.js'

// The library coalesces GLB requests by shape. A failed shape stays blocked
// here across plan/WS updates until a user or online event starts a new attempt.
export function createLotFurniture({library,parent,place,onChange,onStatus}) {
  const entries=new Map(),failed=new Set()
  const waiting=new Set(),active=new Map(),ready=new Set()
  let lastCount=0,lastBusy=false,closed=false,focus=null

  let pumpFrame=null
  function schedulePump(){
    if(closed || !waiting.size || pumpFrame!==null)return
    // WebKit rejects outstanding fetches before pagehide. Starting another
    // fetch from that rejection's microtask can target a departing document.
    // Only refill on a rendering opportunity, coalescing simultaneous finishes.
    if(typeof requestAnimationFrame==='undefined'){queueMicrotask(pump);return}
    pumpFrame=requestAnimationFrame(()=>{
      pumpFrame=null
      pump()
    })
  }

  function launch(entry){
    waiting.delete(entry)
    const shape=entry.item.shape
    if(ready.has(shape)){load(entry);return}
    active.set(shape,(active.get(shape) || 0)+1)
    load(entry).finally(()=>{
      const remaining=active.get(shape)-1
      if(remaining)active.set(shape,remaining)
      else active.delete(shape)
      schedulePump()
    })
  }

  const anchor=shape=>shape==='sofa' || shape==='bed'
  function nextShape(){
    // A shape shared by several rooms inherits the priority of its most
    // visible instance. In overview, first cover rooms that are still empty.
    const served=new Map()
    let foreground=false,background=false,anchorInView=false
    for(const e of entries.values()){
      if(e.loading){
        if(e.room.code===focus){foreground=true;anchorInView ||= anchor(e.item.shape)}
        else background=true
      }
      if(e.loading || (e.root && !e.degraded))served.set(e.room.code,(served.get(e.room.code) || 0)+1)
    }
    let next=null,rank=Infinity,coverage=Infinity
    for(const e of waiting){
      const selected=e.room.code===focus
      const group=selected?(anchor(e.item.shape)?0:1):2
      const count=selected?(anchorInView?e.item.w*e.item.d:0):(served.get(e.room.code) || 0)
      if(group<rank || (group===rank && count<coverage)){
        next=e;rank=group;coverage=count
      }
    }
    const selected=next.room.code===focus
    // Give the anchor bandwidth and a small companion piece its own lane.
    // Once the room is painted, a fourth lane amortizes mobile round trips.
    const limit=anchorInView?2:(foreground || selected)?3:4
    if(active.size>=limit || (!selected && foreground && background))return null
    return next.item.shape
  }
  function pump(){
    if(closed)return
    for(const e of waiting){
      if(entries.get(e.key)!==e)waiting.delete(e)
      else if(ready.has(e.item.shape) || active.has(e.item.shape))launch(e)
    }
    while(waiting.size){
      const shape=nextShape()
      if(!shape)break
      for(const e of waiting)if(e.item.shape===shape)launch(e)
    }
  }
  function setFocus(code){
    if(focus===code)return
    focus=code
    pump()
  }

  function status(){
    let count=0,busy=false
    for(const e of entries.values())if(e.degraded){count++;busy ||= e.loading || waiting.has(e)}
    if(count===lastCount && busy===lastBusy)return
    lastCount=count;lastBusy=busy
    onStatus({count,busy})
  }
  function release(root){
    if(!root)return
    if(root.userData.lightweight)root.userData.dispose()
    else library.release(root)
  }
  function replace(entry,next){
    release(entry.root)
    entry.root=next
    if(next){place(entry);parent.add(next)}
    onChange()
  }
  function proxy(entry){
    entry.degraded=true
    replace(entry,createLotFurnitureProxy(entry.item))
  }
  async function load(entry){
    if(entry.loading)return
    entry.loading=true
    let model
    try{
      const priority=entry.room.code===focus && anchor(entry.item.shape)?'high':focus && entry.room.code!==focus?'low':'auto'
      model=await library.create(entry.item,priority)
    }catch{
      if(entries.get(entry.key)!==entry)return
      failed.add(entry.item.shape)
      entry.loading=false
      if(!entry.degraded)proxy(entry)
      // A slow request can report its offline failure after connectivity returns.
      // Consume that event once, only for the original request.
      if(entry.retryOnFailure){
        entry.retryOnFailure=false
        failed.delete(entry.item.shape)
        waiting.add(entry)
      }
      status()
      return
    }
    if(closed){library.release(model);return}
    ready.add(entry.item.shape)
    // A new instance may have joined the original failing download just after
    // an online event. The successful source is now cached for those siblings.
    if(failed.delete(entry.item.shape)){
      for(const other of entries.values()){
        if(other!==entry && other.item.shape===entry.item.shape && other.degraded && !other.loading)waiting.add(other)
      }
    }
    if(entries.get(entry.key)!==entry){library.release(model);return}
    entry.loading=false;entry.degraded=false
    replace(entry,model)
    status()
  }

  function setItems(plan,selected=focus){
    if(closed)return
    focus=selected
    const keep=new Set(),shapes=new Set()
    for(const room of plan.rooms)for(const item of room.items || []){
      const key=room.code+':'+item.id,signature=[item.shape,item.w,item.d,item.dir || 0].join(':')
      keep.add(key);shapes.add(item.shape)
      const old=entries.get(key)
      if(old?.signature===signature){
        const recolor=old.degraded && (item.color!==old.item.color || item.powered!==old.item.powered)
        old.room=room;old.item=item
        if(recolor)proxy(old)
        else if(old.root)place(old)
        continue
      }
      const keepRoot=old?.item.shape===item.shape
      if(old?.root && !keepRoot){release(old.root);onChange()}
      const entry={key,signature,room,item,root:keepRoot?old.root:null,loading:false,degraded:false}
      entries.set(key,entry)
      if(failed.has(item.shape))proxy(entry)
      else waiting.add(entry)
    }
    for(const [key,e] of entries)if(!keep.has(key)){
      entries.delete(key);release(e.root);onChange()
    }
    for(const shape of failed)if(!shapes.has(shape))failed.delete(shape)
    for(const shape of active.keys())if(!shapes.has(shape))library.cancel?.(shape)
    pump();status()
  }
  function retry(online=false){
    if(closed)return
    for(const entry of entries.values()){
      if(entry.loading){
        if(online && !entry.degraded)entry.retryOnFailure=true
      }else if(entry.degraded){
        failed.delete(entry.item.shape)
        waiting.add(entry)
      }
    }
    pump();status()
  }
  function dispose(){
    closed=true
    if(pumpFrame!==null){cancelAnimationFrame(pumpFrame);pumpFrame=null}
    for(const shape of active.keys())library.cancel?.(shape)
    for(const e of entries.values())release(e.root)
    entries.clear();failed.clear();waiting.clear();ready.clear()
  }
  return {setItems,setFocus,retry,dispose}
}
