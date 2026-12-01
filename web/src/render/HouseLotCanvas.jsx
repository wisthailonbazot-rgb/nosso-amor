import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {consumeMapTap} from '../lib/mapTap.js'
import HouseMapPins, {activatePin, drawMapPins} from '../components/HouseMapPins'
import {isLotStreet, lotPlaces} from '../world/lotInteractions'
import { drawItem } from './furniture'
import { project, tileDiamond, unproject } from './iso'
import { drawHousePet, drawMess } from './room'
import { Painter } from './pixel'
import {buildHousePlan,cellKey,roomCorners} from './housePlan'
import {createResidentTraffic} from '../world/lotTraffic'
import {createSceneFoley} from '../world/sceneFoley'
import { lotMetrics, makeLotFloor } from './houseLotRender'

export default function HouseLotCanvas(props) {
  const [Scene,setScene]=useState(null)
  const [flat,setFlat]=useState(false)
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    if(flat)return
    let alive=true
    import('../world/HouseWorldView.jsx').then(module=>{
      if(alive)setScene(()=>module.default)
    }).catch(()=>{if(alive){setFailed(true);setFlat(true)}})
    return ()=>{alive=false}
  },[flat])
  if(flat)return <>
    <HouseLotPlan {...props}/>
    <div className="lot-render-choice">
      {failed && <span role="status">A planta leve está ativa neste aparelho.</span>}
      <button type="button" onClick={()=>{setFailed(false);setFlat(false)}}>Abrir em 3D</button>
    </div>
  </>
  if(!Scene)return <div className="lot-loading" role="status">Preparando a casa em 3D…</div>
  return <Scene {...props} onFlat={()=>setFlat(true)} onFailure={()=>{setFailed(true);setFlat(true)}}/>
}

function HouseLotPlan({ sceneActions, onVisit, rooms, doors=[], activeRoom, editing=false, hover, selectedId, onPickTile, onReleaseTile, onTapPet, onTapItem, onCleanMess, floorTool=false, wallTool, onFloorStroke, onWallStroke, pets=[], routines=[] }) {
  const toolActive=floorTool || wallTool
  const onStroke=wallTool ? onWallStroke : onFloorStroke
  const holderRef=useRef(null), canvasRef=useRef(null)
  const traffic=useMemo(()=>createResidentTraffic(),[])
  const petTargets = useRef([])
  const [scale,setScale]=useState(.25), [fullWalls,setFullWalls]=useState(false)
  const [fitScale,setFitScale]=useState(.25)
  const plan=useMemo(()=>buildHousePlan(rooms,doors),[rooms,doors])
  const metrics=useMemo(()=>lotMetrics(plan),[plan.cols,plan.rows])
  const hasPets=!!pets.some(p=>p.species)
  const places=useMemo(()=>lotPlaces(plan,hasPets),[plan,hasPets])
  const pins=useRef(new Map())
  const usePins=!!onVisit && !editing
  const activate=key=>activatePin(key,{onVisit,onTapPet,pets},places)
  const roomGeometry = activeRoom && [activeRoom.code,activeRoom.x,activeRoom.y,activeRoom.w,activeRoom.h].join(':')
  const geometryKey=JSON.stringify(plan.rooms.map(r=>[r.code,r.x,r.y,r.w,r.h,r.floor,r.wall,r.tiles,r.partitions]))+plan.doors.map(d=>d.key).join('|')
  // Arrastar um móvel muda `plan.occupied`, mas não muda chão, paredes ou
  // paisagem. Recriar um canvas de milhares de pixels a cada pointermove era
  // a principal engasgada do editor.
  const floor=useMemo(()=>makeLotFloor(plan,metrics,fullWalls),[geometryKey,metrics,fullWalls])
  const current=useRef(null)
  current.current={plan,places,usePins,metrics,floor,editing,hover,selectedId,activeRoom,pets,routines,fullWalls}

  useLayoutEffect(()=>{
    const h=holderRef.current
    let frame=0
    const measure=()=>{
      if(!h.clientWidth || !h.clientHeight)return
      const fit=Math.min(1,h.clientWidth/metrics.width,h.clientHeight/metrics.height)
      let focus=fit,center=[metrics.width/2,metrics.height/2]
      if(activeRoom){
        const tall=activeRoom.outdoor ? .7 : 1.7
        const points=roomCorners(activeRoom).flatMap(([x,y])=>[project(x,y,0,metrics.origin),project(x,y,tall,metrics.origin)])
        const xs=points.map(p=>p[0]),ys=points.map(p=>p[1])
        const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys)
        focus=Math.max(fit,Math.min(1.5,.93*h.clientWidth/(right-left),.91*h.clientHeight/(bottom-top)))
        center=[(left+right)/2,(top+bottom)/2]
      }
      setFitScale(fit);setScale(focus)
      cancelAnimationFrame(frame)
      frame=requestAnimationFrame(()=>{
        h.scrollLeft=Math.max(0,center[0]*focus-h.clientWidth/2)
        h.scrollTop=Math.max(0,center[1]*focus-h.clientHeight/2)
      })
    }
    measure()
    const observer=new ResizeObserver(measure);observer.observe(h)
    return ()=>{observer.disconnect();cancelAnimationFrame(frame)}
  },[metrics.width,metrics.height,roomGeometry])

  function zoom(value) {
    const h=holderRef.current, next=Math.max(fitScale,Math.min(2,value))
    const cx=(h.scrollLeft+h.clientWidth/2)/scale, cy=(h.scrollTop+h.clientHeight/2)/scale
    setScale(next)
    requestAnimationFrame(()=>{h.scrollLeft=cx*next-h.clientWidth/2;h.scrollTop=cy*next-h.clientHeight/2})
  }

  useEffect(()=>{
    const p=new Painter(canvasRef.current); p.resize(metrics.width,metrics.height)
    const foley=createSceneFoley(holderRef.current)
    const canvas=canvasRef.current, holder=holderRef.current
    let frame=0, last=null, nextPaint=0, t=0, visible=true
    function paint(now) {
      if(!visible || document.hidden)return
      frame=requestAnimationFrame(paint)
      if(now+.75<nextPaint)return
      const interval=1000/30
      nextPaint=nextPaint && now-nextPaint<interval*2 ? nextPaint+interval : now+interval
      const dt=last===null ? 0 : Math.min(.08,(now-last)/1000)
      last=now;t+=dt*1000
      const s=current.current, queue=[]
      p.ctx.drawImage(s.floor,0,0)
      if(s.activeRoom?.unlocked===false){
        const corners=roomCorners(s.activeRoom,.14)
        p.strokePoly(corners.map(([x,y])=>project(x,y,.38,metrics.origin)),'#d79e60')
        for(const [x,y] of corners)p.line(...project(x,y,0,metrics.origin),...project(x,y,.56,metrics.origin),'#96633b')
      }
      for(const room of s.plan.rooms) {
        for(const item of room.items || []) {
          const control=Object.values(room.ambience || {}).find(setting=>setting.codes.includes(item.code))
          queue.push({...item,powered:control?.enabled,col:room.x+item.col,row:room.y+item.row,roomCode:room.code})
        }
        for(const mess of room.mess || []) queue.push({...mess,col:room.x+mess.col,row:room.y+mess.row,w:1,d:1,mess:true})
      }
      const surface=canvas.getBoundingClientRect(), clip=holder.getBoundingClientRect()
      function inFrame(walk) {
        const [x,y]=project(walk.x,walk.z,.35,metrics.origin)
        const px=surface.left+x*surface.width/metrics.width, py=surface.top+y*surface.height/metrics.height
        return px>=clip.left && px<=clip.right && py>=clip.top && py<=clip.bottom
      }
      const walkers=traffic.update(s.plan,s.pets,{now:t/1000,dt,editing:s.editing,routines:s.routines,inFrame,
        audibleRoom:s.activeRoom?.code ?? null,onAudibleTarget:foley.setTarget,onFoley:foley.play,
        onStep:species=>{if(foley.inView())window.casalSound?.('pet-step',species)}})
      const petPins=[]
      function pinPoint(x,z,height) {
        const [px,py]=project(x,z,height,metrics.origin)
        return {x:px*surface.width/metrics.width,y:py*surface.height/metrics.height}
      }
      for(const pet of s.pets){
        const walk=walkers.get(pet.id)
        if(!walk)continue
        const x=walk.x+((walk.restSpot?.x ?? walk.x)-walk.x)*walk.restBlend
        const z=walk.z+((walk.restSpot?.z ?? walk.z)-walk.z)*walk.restBlend
        if(s.usePins)petPins.push({key:'pet-'+pet.id,head:pinPoint(x,z,.95),foot:pinPoint(x,z,.05),halfWidth:31*surface.width/metrics.width})
        queue.push({...pet,_pet:true,col:x-.5,row:z-.5,w:1,d:1,action:walk.action,
          olhando:Math.sin(walk.yaw)-Math.cos(walk.yaw)>=0?'direita':'esquerda'})
      }
      if(s.usePins)drawMapPins(pins,s.plan,s.places,petPins,pinPoint,surface,clip,holder.closest('.house-map-stage'))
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
    function resume(){
      cancelAnimationFrame(frame)
      last=null;nextPaint=0
      if(visible && !document.hidden)frame=requestAnimationFrame(paint)
    }
    const observer=window.IntersectionObserver && new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting
      resume()
    })
    observer?.observe(holder)
    document.addEventListener('visibilitychange',resume)
    resume()
    return ()=>{
      cancelAnimationFrame(frame);observer?.disconnect()
      document.removeEventListener('visibilitychange',resume);foley.dispose()
    }
  },[metrics])

  function target(e) {
    const rect=canvasRef.current.getBoundingClientRect()
    const x=(e.clientX-rect.left)*metrics.width/rect.width,y=(e.clientY-rect.top)*metrics.height/rect.height
    const [col,row]=unproject(x,y,metrics.origin), room=plan.byCode.get(plan.cells.get(cellKey(col,row)))
    if(usePins && isLotStreet(plan,col,row))return {street:true}
    if(!room)return null
    if(room.outdoor&&(col<room.x||col>=room.x+room.w||row<room.y||row>=room.y+room.h))return null
    return {roomCode:room.code,col:col-room.x,row:row-room.y,x,y}
  }
  const drag=useRef(null)
  function down(e) {
    if(!e.isPrimary && drag.current) {
      drag.current.moved=true
      if(drag.current.paint)onStroke?.(null,'cancel')
      drag.current.paint=false
      drag.current.item=false
      return
    }
    if (drag.current || !e.isPrimary || e.button!==0) return
    const tile=target(e), room=tile && plan.byCode.get(tile.roomCode)
    const paint=toolActive && room?.code===activeRoom?.code
    const hit=editing && !toolActive && room?.code===activeRoom?.code && room.items?.some((i)=>tile.col>=i.col&&tile.col<i.col+i.w&&tile.row>=i.row&&tile.row<i.row+i.d)
    const h=holderRef.current
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:h.scrollLeft,top:h.scrollTop,item:hit,paint,tile,pin:usePins && e.target.closest('[data-lot-target]')?.dataset.lotTarget}
    if(paint)onStroke?.(tile,'start')
    try{h.setPointerCapture(e.pointerId)}catch{/* ponteiro já encerrado */}
    if(hit)onPickTile?.(tile,e)
  }
  function move(e) {
    const d=drag.current;if(!d||d.id!==e.pointerId)return
    if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>=7)d.moved=true
    if(d.paint){const tile=target(e);if(tile?.roomCode===activeRoom?.code)onStroke?.(tile,'move')}
    else if(d.item) {const tile=target(e);if(tile)onPickTile?.(tile,e,true)}
    else {holderRef.current.scrollLeft=d.left-(e.clientX-d.x);holderRef.current.scrollTop=d.top-(e.clientY-d.y)}
  }
  function up(e) {
    const d=drag.current
    if (!d || d.id!==e.pointerId) return
    drag.current=null
    if(d.paint)onStroke?.(target(e),'end')
    if(!d.paint && !d.item && !d.moved && Math.hypot(e.clientX-d.x,e.clientY-d.y)<7) {
      const rect=canvasRef.current.getBoundingClientRect()
      const x=(e.clientX-rect.left)*metrics.width/rect.width
      const y=(e.clientY-rect.top)*metrics.height/rect.height
      const touched=!editing && [...petTargets.current].reverse().find(p =>
        Math.abs(x-p.x)<=31 && y>=p.y-52 && y<=p.y+2)
      const mess=!editing && d.tile && plan.byCode.get(d.tile.roomCode)?.mess?.find(m=>m.col===d.tile.col && m.row===d.tile.row)
      if(!editing && (d.pin || touched || d.tile))consumeMapTap(e)
      if(usePins && d.pin)activate(d.pin)
      else if(touched) onTapPet?.(touched.pet)
      else if(mess && onCleanMess) onCleanMess(mess)
      else if(usePins && d.tile?.street)onVisit('/cidade')
      else if(d.tile && !d.tile.street){
        const room=plan.byCode.get(d.tile.roomCode)
        const item=!editing && room?.items?.find(i=> d.tile.col>=i.col && d.tile.col<i.col+i.w && d.tile.row>=i.row && d.tile.row<i.row+i.d)
        if(item && onTapItem)onTapItem(room,item,e)
        else onPickTile?.(d.tile,e)
      }
    }
    onReleaseTile?.(target(e),e)
    try{holderRef.current.releasePointerCapture(e.pointerId)}catch{/* já solto */}
  }
  function cancel(e) {
    if(drag.current?.id!==e.pointerId)return
    if(drag.current.paint)onStroke?.(null,'cancel')
    drag.current=null
    onReleaseTile?.(null,e)
  }
  return <div className="lot-wrap">
    <div className="lot-toolbar">
      <button type="button" onClick={()=>{setScale(fitScale);holderRef.current.scrollLeft=0;holderRef.current.scrollTop=0}}>Ver lote</button>
      <button type="button" aria-label="Afastar casa" disabled={scale<=fitScale+.001} onClick={()=>zoom(scale/1.5)}>−</button>
      <span>{Math.round(scale*100)}%</span>
      <button type="button" aria-label="Aproximar casa" disabled={scale>=2} onClick={()=>zoom(scale*1.5)}>+</button>
      <button type="button" aria-pressed={fullWalls} onClick={()=>setFullWalls(!fullWalls)}>{fullWalls?'Paredes altas':'Paredes recortadas'}</button>
    </div>
    <div className="house-map-stage">
    <div ref={holderRef} className={`lot-holder ${editing?'editando':''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      <div style={{minHeight:'100%',width:'max-content',minWidth:'100%',display:'flex',alignItems:'center'}}>
        <div className="lot-surface" style={{width:metrics.width*scale,height:metrics.height*scale}}>
        <canvas ref={canvasRef} className="lot-canvas" aria-label="Planta da casa e quintal conectados" style={{width:metrics.width*scale,height:metrics.height*scale}}/>
        {usePins && <HouseMapPins pins={pins} places={places} pets={pets} onActivate={activate}/>}
        {plan.rooms.filter(r => !editing || r.code === activeRoom?.code).map(r => {
          const [x,y]=project(r.x+r.w/2,r.y+1,0,metrics.origin)
          return <span key={r.code} aria-hidden="true" className={r.code===activeRoom?.code ? 'lot-label active' : 'lot-label'}
            style={{left:x*scale,top:y*scale}}>{r.name}</span>
        })}
        </div>
      </div>
    </div>
    <div className="lot-hint">{editing?'Arraste um móvel; no chão vazio, mova a câmera':'Aproxime e arraste para explorar a casa'}</div>
    {sceneActions}
    </div>
  </div>
}
