import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { drawItem } from './furniture'
import { project, tileDiamond, unproject } from './iso'
import { drawHousePet, drawMess } from './room'
import { Painter } from './pixel'
import { buildHousePlan, canStep, cellKey, findPath, freeCell } from './housePlan'
import { pontosDeInteresse } from './petWander'
import { lotMetrics, makeLotFloor } from './houseLotRender'

export default function HouseLotCanvas({ rooms, doors=[], activeRoom, editing=false, hover, selectedId, onPickTile, onReleaseTile, onTapPet, pets=[] }) {
  const holderRef=useRef(null), canvasRef=useRef(null), walkers=useRef(new Map())
  const petTargets = useRef([])
  const [scale,setScale]=useState(.25), [fullWalls,setFullWalls]=useState(false)
  const [fitScale,setFitScale]=useState(.25)
  const plan=useMemo(()=>buildHousePlan(rooms,doors),[rooms,doors])
  const metrics=useMemo(()=>lotMetrics(plan),[plan.cols,plan.rows])
  const roomGeometry = plan.rooms.map(r => [r.code,r.x,r.y,r.w,r.h].join(':')).join('|')
  const geometryKey=plan.rooms.map((r)=>`${r.code}:${r.x}:${r.y}:${r.w}:${r.h}:${r.floor}:${r.wall}`).join('|')+plan.doors.map((d)=>d.key).join('|')
  // Arrastar um móvel muda `plan.occupied`, mas não muda chão, paredes ou
  // paisagem. Recriar um canvas de milhares de pixels a cada pointermove era
  // a principal engasgada do editor.
  const floor=useMemo(()=>makeLotFloor(plan,metrics,fullWalls),[geometryKey,metrics,fullWalls])
  const current=useRef(null)
  current.current={plan,metrics,floor,editing,hover,selectedId,activeRoom,pets,fullWalls}

  useLayoutEffect(()=>{
    const h=holderRef.current
    const measure=()=>{
      const fit=Math.min(1,h.clientWidth/metrics.width,h.clientHeight/metrics.height)
      const focus=Math.min(1,fit*1.8)
      setFitScale(fit); setScale(focus)
      requestAnimationFrame(()=>{
        const inside=plan.rooms.filter((r)=>!r.outdoor)
        const centers=inside.map((r)=>project(r.x+r.w/2,r.y+r.h/2,.7,metrics.origin))
        const center=centers.length
          ? [centers.reduce((sum,p)=>sum+p[0],0)/centers.length,centers.reduce((sum,p)=>sum+p[1],0)/centers.length]
          : [metrics.width/2,metrics.height/2]
        h.scrollLeft=Math.max(0,center[0]*focus-h.clientWidth/2)
        h.scrollTop=Math.max(0,center[1]*focus-h.clientHeight/2)
      })
    }
    measure()
    const observer=new ResizeObserver(measure); observer.observe(h)
    return ()=>observer.disconnect()
  },[metrics.width,metrics.height,roomGeometry])

  function zoom(value) {
    const h=holderRef.current, next=Math.max(fitScale,Math.min(2,value))
    const cx=(h.scrollLeft+h.clientWidth/2)/scale, cy=(h.scrollTop+h.clientHeight/2)/scale
    setScale(next)
    requestAnimationFrame(()=>{h.scrollLeft=cx*next-h.clientWidth/2;h.scrollTop=cy*next-h.clientHeight/2})
  }

  useEffect(()=>{
    const p=new Painter(canvasRef.current); p.resize(metrics.width,metrics.height)
    let frame=0, last=0
    function paint(t) {
      frame=requestAnimationFrame(paint)
      if(t-last<33) return
      const dt=Math.min(.08,(t-last)/1000); last=t
      const s=current.current, queue=[]
      p.ctx.drawImage(s.floor,0,0)
      for(const room of s.plan.rooms) {
        for(const item of room.items || []) queue.push({...item,col:room.x+item.col,row:room.y+item.row,roomCode:room.code})
        for(const mess of room.mess || []) queue.push({...mess,col:room.x+mess.col,row:room.y+mess.row,w:1,d:1,mess:true})
      }
      const live=new Set()
      for(const pet of s.pets.filter((p)=>p.species)) {
        live.add(pet.id)
        let walk=walkers.current.get(pet.id)
        if(!walk || walk.sourceRoom!==pet.room_code || !s.plan.cells.has(cellKey(...walk.cell)) || s.plan.occupied.has(cellKey(...walk.cell))) {
          const cell=freeCell(s.plan,pet.room_code)
          if(!cell) continue
          walk={cell,pos:[...cell],path:[],activity:null,wait:t+500+(pet.id%5)*210,step:0,lastSound:0,sourceRoom:pet.room_code};walkers.current.set(pet.id,walk)
        }
        const frozen=pet.sick || pet.mood==='sonolento' || pet.reaction || s.editing
        if(!frozen) {
          if(walk.path.length && !canStep(s.plan,walk.cell,walk.path[0])) {walk.path=[];walk.pos=[...walk.cell];walk.activity=null}
          if(!walk.path.length && t>walk.wait) {
            const roomCode=s.plan.cells.get(cellKey(...walk.cell))
            const room=s.plan.byCode.get(roomCode)
            walk.activity=null
            if (room && walk.step % 2 === 0) {
              const nearby = pontosDeInteresse(room.items, (c,r) =>
                c >= 0 && r >= 0 && c < room.w && r < room.h &&
                !s.plan.occupied.has(cellKey(room.x+c, room.y+r)))
              if (nearby.length) {
                const interest = nearby[(Math.floor(walk.step/2) + pet.id) % nearby.length]
                for (const [c,r] of interest.vizinhas) {
                  const path=findPath(s.plan,walk.cell,[room.x+c,room.y+r])
                  if (path.length) {
                    walk.path=path.slice(1)
                    walk.activity=interest
                    walk.step++
                    break
                  }
                }
              }
            }
            const targets=s.plan.doors.flatMap((d)=>d.a===roomCode?[d.b]:d.b===roomCode?[d.a]:[])
            for(let n=0;!walk.activity && n<targets.length;n++) {
              const target=freeCell(s.plan,targets[(walk.step+n)%targets.length])
              const path=target?findPath(s.plan,walk.cell,target):[]
              if(path.length>1) {walk.path=path.slice(1);walk.step++;break}
            }
            walk.wait=t+(walk.activity?.dur[0] ?? 2200)
          }
          if(walk.path.length) {
            const target=walk.path[0], dx=target[0]-walk.pos[0],dy=target[1]-walk.pos[1],dist=Math.hypot(dx,dy),step=dt*1.6
            if(dist<=step) {
              walk.cell=[...target];walk.pos=[...target];walk.path.shift()
              // Som acompanha distância percorrida, não o número de quadros.
              // Assim celular rápido e lento ouvem a mesma quantidade de passos.
              if(t-walk.lastSound>360){window.casalSound?.('pet-step',pet.species);walk.lastSound=t}
              if(!walk.path.length)walk.wait=t+(walk.activity?.dur[0] ?? 2200)
            }
            else {walk.pos[0]+=dx/dist*step;walk.pos[1]+=dy/dist*step}
            walk.facing=dx-dy>=0?'direita':'esquerda'
          }
        }
        queue.push({...pet,_pet:true,col:walk.pos[0],row:walk.pos[1],w:1,d:1,olhando:walk.facing || 'direita',action:pet.reaction || (pet.sick?'doente':pet.mood==='sonolento'?'dormir':walk.path.length && !s.editing?'andar':walk.activity?.acao || 'parado')})
      }
      for(const id of walkers.current.keys())if(!live.has(id))walkers.current.delete(id)
      // Paredes e portas dividem a fila de profundidade com os móveis.
      queue.sort((a,b)=>(a.col+a.row+(a.w+a.d)/2)-(b.col+b.row+(b.w+b.d)/2))
      const targets=[]
      for(const item of queue) {
        if(item._pet) {
          drawHousePet(p,item,metrics.origin,t)
          const [x,y]=project(item.col+.5,item.row+.5,.05,metrics.origin)
          targets.push({pet:item,x,y})
        }
        else if(item.mess)drawMess(p,item,metrics.origin,t)
        else {
          if(s.editing && item.roomCode===s.activeRoom?.code && item.id===s.selectedId)
            for(let r=0;r<item.d;r++)for(let c=0;c<item.w;c++)p.fillPoly(tileDiamond(item.col+c,item.row+r,metrics.origin),'rgba(255,207,107,.5)')
          drawItem(p,item,metrics.origin,t)
        }
      }
      petTargets.current=targets
      if(s.editing && s.hover) {
        const room=s.plan.byCode.get(s.hover.roomCode || s.activeRoom?.code)
        if(room) for(let r=0;r<s.hover.d;r++)for(let c=0;c<s.hover.w;c++)p.fillPoly(tileDiamond(room.x+s.hover.col+c,room.y+s.hover.row+r,metrics.origin,.02),s.hover.ok?'rgba(127,214,176,.5)':'rgba(255,107,107,.5)')
      }
    }
    paint(performance.now())
    return ()=>cancelAnimationFrame(frame)
  },[metrics])

  function target(e) {
    const rect=canvasRef.current.getBoundingClientRect()
    const x=(e.clientX-rect.left)*metrics.width/rect.width,y=(e.clientY-rect.top)*metrics.height/rect.height
    const [col,row]=unproject(x,y,metrics.origin), room=plan.byCode.get(plan.cells.get(cellKey(col,row)))
    if(!room)return null
    if(room.outdoor&&(col<room.x||col>=room.x+room.w||row<room.y||row>=room.y+room.h))return null
    return {roomCode:room.code,col:col-room.x,row:row-room.y,x,y}
  }
  const drag=useRef(null)
  function down(e) {
    if (drag.current || !e.isPrimary) return
    const tile=target(e), room=tile && plan.byCode.get(tile.roomCode)
    const hit=editing && room?.code===activeRoom?.code && room.items?.some((i)=>tile.col>=i.col&&tile.col<i.col+i.w&&tile.row>=i.row&&tile.row<i.row+i.d)
    const h=holderRef.current
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:h.scrollLeft,top:h.scrollTop,item:hit,tile}
    try{h.setPointerCapture(e.pointerId)}catch{/* ponteiro já encerrado */}
    if(hit)onPickTile?.(tile,e)
  }
  function move(e) {
    const d=drag.current;if(!d||d.id!==e.pointerId)return
    if(d.item) {const tile=target(e);if(tile)onPickTile?.(tile,e,true)}
    else {holderRef.current.scrollLeft=d.left-(e.clientX-d.x);holderRef.current.scrollTop=d.top-(e.clientY-d.y)}
  }
  function up(e) {
    const d=drag.current
    if (!d || d.id!==e.pointerId) return
    drag.current=null
    if(d && d.id===e.pointerId && !d.item && Math.hypot(e.clientX-d.x,e.clientY-d.y)<7) {
      const rect=canvasRef.current.getBoundingClientRect()
      const x=(e.clientX-rect.left)*metrics.width/rect.width
      const y=(e.clientY-rect.top)*metrics.height/rect.height
      const touched=!editing && [...petTargets.current].reverse().find(p =>
        Math.abs(x-p.x)<=31 && y>=p.y-52 && y<=p.y+2)
      if(touched) onTapPet?.(touched.pet)
      else if(d.tile) onPickTile?.(d.tile,e)
    }
    onReleaseTile?.(target(e),e)
    try{holderRef.current.releasePointerCapture(e.pointerId)}catch{/* já solto */}
  }
  return <div className="lot-wrap">
    <div className="lot-toolbar">
      <button type="button" onClick={()=>{setScale(fitScale);holderRef.current.scrollLeft=0;holderRef.current.scrollTop=0}}>Ver lote</button>
      <button type="button" aria-label="Afastar casa" disabled={scale<=fitScale+.001} onClick={()=>zoom(scale/1.5)}>−</button>
      <span>{Math.round(scale*100)}%</span>
      <button type="button" aria-label="Aproximar casa" disabled={scale>=2} onClick={()=>zoom(scale*1.5)}>+</button>
      <button type="button" aria-pressed={fullWalls} onClick={()=>setFullWalls(!fullWalls)}>{fullWalls?'Paredes altas':'Paredes recortadas'}</button>
    </div>
    <div ref={holderRef} className={`lot-holder ${editing?'editando':''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={(e)=>{drag.current=null;onReleaseTile?.(null,e)}}>
      <div style={{minHeight:'100%',width:'max-content',minWidth:'100%',display:'flex',alignItems:'center'}}>
        <div className="lot-surface" style={{width:metrics.width*scale,height:metrics.height*scale}}>
        <canvas ref={canvasRef} className="lot-canvas" aria-label="Planta da casa e quintal conectados" style={{width:metrics.width*scale,height:metrics.height*scale}}/>
        {plan.rooms.filter(r => !editing || r.code === activeRoom?.code).map(r => {
          const [x,y]=project(r.x+r.w/2,r.y+1,0,metrics.origin)
          return <span key={r.code} aria-hidden="true" className={r.code===activeRoom?.code ? 'lot-label active' : 'lot-label'}
            style={{left:x*scale,top:y*scale}}>{r.name}</span>
        })}
        </div>
      </div>
    </div>
    <div className="lot-hint">{editing?'Arraste um móvel; no chão vazio, mova a câmera':'Aproxime e arraste para explorar a casa'}</div>
  </div>
}
