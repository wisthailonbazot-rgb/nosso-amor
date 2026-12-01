import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { buildHousePlan } from '../render/housePlan'
import { createLotWorld } from './lotWorld'
import { LIGHT_PERIODS, localLightPeriod } from './lotLighting'
import {consumeMapTap} from '../lib/mapTap.js'
import HouseMapPins, {activatePin, drawMapPins} from '../components/HouseMapPins'
import {isLotStreet, lotPlaces} from './lotInteractions'
import './worldView.css'

const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)

export default function HouseWorldView(props) {
  const {rooms,doors,activeRoom,editing,floorTool,wallTool,onFlat}=props
  const drawing=!!(floorTool || wallTool)
  const strokeName=wallTool ? 'onWallStroke' : 'onFloorStroke'
  const mount=useRef(null), world=useRef(null), latest=useRef(props)
  const gesture=useRef(null), fingers=useRef(new Map()), expandButton=useRef(null)
  const [overview,setOverview]=useState(false), [fullWalls,setWalls]=useState(false)
  const [following,setFollowing]=useState(false), [expanded,expand]=useState(false)
  const [period,setPeriod]=useState(localLightPeriod)
  const [models,setModels]=useState(null)
  const plan=useMemo(()=>buildHousePlan(rooms,doors),[rooms,doors])
  const hasPets=!!props.pets?.some(p=>p.species)
  const places=useMemo(()=>lotPlaces(plan,hasPets),[plan,hasPets])
  const pins=useRef(new Map())
  const usePins=!!props.onVisit && !editing
  const activate=key=>activatePin(key,props,places)
  function onMapPins(project,pets) {
    const host=mount.current,rect=host.getBoundingClientRect()
    drawMapPins(pins,plan,places,pets,project,rect,rect,host.closest('.house-map-stage'))
  }
  latest.current={...props,plan,onMapPins:usePins ? onMapPins : null,pets:props.pets || [],onModelStatus:setModels}

  useLayoutEffect(()=>{
    const host=mount.current
    const canvas=document.createElement('canvas')
    canvas.setAttribute('aria-label','Maquete tridimensional da casa e do quintal. Arraste para girar a vista. Use dois dedos para deslocar e ajustar o zoom.')
    host.append(canvas)
    let engine,closed=false
    const fail=(error)=>{
      if(closed)return
      closed=true
      console.warn('Planta leve ativada:',error?.message || 'contexto 3D indisponível')
      latest.current.onFailure?.()
    }
    const retry=()=>engine?.reloadModels(true)
    window.addEventListener('online',retry)
    try {
      engine=createLotWorld(canvas,{onFailure:fail})
      world.current=engine
      engine.setState(latest.current)
    } catch(error){fail(error)}
    return ()=>{
      closed=true
      gesture.current=null;fingers.current.clear()
      window.removeEventListener('online',retry)
      world.current=null;engine?.dispose();canvas.remove()
    }
  },[])
  useLayoutEffect(()=>{
    try {world.current?.setState(latest.current)} catch(error){latest.current.onFailure?.(error)}
  })
  useEffect(()=>{
    setOverview(false);setFollowing(false)
  },[activeRoom?.code])
  useEffect(()=>{
    if(!expanded)return
    const before=document.body.style.overflow
    document.body.style.overflow='hidden'
    function handle(e){if(e.key==='Escape'){expand(false);expandButton.current?.focus()}}
    window.addEventListener('keydown',handle)
    return ()=>{document.body.style.overflow=before;window.removeEventListener('keydown',handle)}
  },[expanded])

  useLayoutEffect(()=>{
    if(props.routineFocus)expand(false)
  },[props.routineFocus])

  function screen(e){
    const rect=mount.current.getBoundingClientRect()
    return {x:e.clientX-rect.left,y:e.clientY-rect.top}
  }
  function resetFollow(){if(following){setFollowing(false);world.current?.setFollowing(false)}}
  function endStroke(cancel,e) {
    const g=gesture.current
    if(g?.kind==='paint')latest.current[g.strokeName]?.(cancel ? null : world.current?.floorAt(g.last.x,g.last.y),cancel?'cancel':'end')
    if(g?.kind==='item')latest.current.onReleaseTile?.(null,e)
  }
  function down(e) {
    if(e.button!==0 || !world.current)return
    const point=screen(e), engine=world.current
    fingers.current.set(e.pointerId,point)
    try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* already released */}
    const [a,b]=fingers.current.values()
    if(b) {
      endStroke(true,e);resetFollow()
      gesture.current={kind:'pinch',center:mid(a,b),distance:Math.max(1,gap(a,b))}
      return
    }
    const tile=engine.floorAt(point.x,point.y)
    const pin = usePins && e.target.closest('[data-lot-target]')?.dataset.lotTarget
    const ground = engine.floorPoint(point.x,point.y)
    const hit=pin ? {kind:'pin',key:pin} : drawing ? null : engine.hitAt(point.x,point.y)
    const pick=hit?.kind==='item' ? hit.tile : tile
    const moveItem=editing && !drawing && pick?.roomCode===activeRoom.code &&
      (hit?.kind==='item' || activeRoom.items?.some(i=>pick.col>=i.col && pick.col<i.col+i.w && pick.row>=i.row && pick.row<i.row+i.d))
    const paint=editing && drawing && tile?.roomCode===activeRoom.code
    gesture.current={kind:paint?'paint':moveItem?'item':'tap',id:e.pointerId,
      origin:point,last:point,ground,tile:pick,hit,moved:false,strokeName}
    if(paint)props[strokeName]?.(tile,'start')
    if(moveItem)props.onPickTile?.(pick,e)
  }
  function move(e) {
    const engine=world.current,g=gesture.current
    if(!engine || !g || !fingers.current.has(e.pointerId))return
    const point=screen(e)
    fingers.current.set(e.pointerId,point)
    if(g.kind==='pinch') {
      const [a,b]=fingers.current.values()
      if(!a || !b)return
      const center=mid(a,b),distance=Math.max(1,gap(a,b))
      const anchor=engine.floorPoint(g.center.x,g.center.y)
      engine.zoom(distance/g.distance,center.x,center.y)
      engine.pan(anchor,engine.floorPoint(center.x,center.y))
      g.center=center;g.distance=distance
      return
    }
    if(g.id!==e.pointerId)return
    if(gap(point,g.origin)>5)g.moved=true
    if(g.kind==='paint') {
      const tile=engine.floorAt(point.x,point.y)
      if(tile?.roomCode===activeRoom.code)props[g.strokeName]?.(tile,'move')
    } else if(g.kind==='item' && g.moved && g.ground) {
      const pos=engine.floorPoint(point.x,point.y)
      if(pos)props.onPickTile?.({...g.tile,col:g.tile.col+Math.round(pos.x-g.ground.x),row:g.tile.row+Math.round(pos.z-g.ground.z)},e,true)
    } else if(g.kind==='tap' && g.moved) {
      resetFollow()
      engine.orbit(point.x-g.last.x,point.y-g.last.y)
    }
    g.last=point
  }
  function up(e,cancel=false) {
    const engine=world.current,g=gesture.current
    fingers.current.delete(e.pointerId)
    if(!g || !engine)return
    if(g.kind==='pinch'){
      const remaining=fingers.current.entries().next().value
      if(fingers.current.size<2)gesture.current=remaining ? {kind:'tap',id:remaining[0],
        origin:remaining[1],last:remaining[1],moved:true} : null
      return
    }
    if(g.id!==e.pointerId)return
    g.last=screen(e)
    endStroke(cancel,e)
    if(!cancel && !g.moved && g.kind==='tap' && gap(g.origin,g.last)<=5){
      if(!editing && (g.hit || g.tile || (g.ground && isLotStreet(plan,g.ground.x,g.ground.z))))consumeMapTap(e)
      const hit=g.hit
      if(usePins && hit?.kind==='pin')activate(hit.key)
      else if(!editing && hit?.kind==='pet')props.onTapPet?.(hit.pet)
      else if(!editing && hit?.kind==='item' && props.onTapItem)props.onTapItem(hit.room,hit.item,e)
      else if(!editing && hit?.kind==='mess' && props.onCleanMess){
        engine.pulse(hit.room.x+hit.mess.col+.5,hit.room.y+hit.mess.row+.5,0)
        props.onCleanMess(hit.mess)
      } else if(usePins && !hit && g.ground && isLotStreet(plan,g.ground.x,g.ground.z))props.onVisit('/cidade')
      else if(g.tile)props.onPickTile?.(g.tile,e)
    }
    gesture.current=null
  }
  function frame(all){
    setFollowing(false);setOverview(all);world.current?.setOverview(all)
  }
  function changePeriod(){
    const keys=Object.keys(LIGHT_PERIODS),next=keys[(keys.indexOf(period)+1)%keys.length]
    setPeriod(next);world.current?.period(next)
  }
  const resident=props.pets?.find(p=>p.active && p.species) || props.pets?.find(p=>p.species)
  return <section className={'world-house'+(expanded?' expanded':'')} aria-label="Visualização tridimensional da casa">
    <div className="world-toolbar">
      <div className="world-switch" aria-label="Enquadramento">
        <button type="button" aria-pressed={!overview} onClick={()=>frame(false)}>{activeRoom?.name || 'Cômodo'}</button>
        <button type="button" aria-pressed={overview} onClick={()=>frame(true)}>Ver lote</button>
      </div>
      <button type="button" className="world-day" onClick={changePeriod} title="Mudar a iluminação" aria-label={'Mudar iluminação, atual '+LIGHT_PERIODS[period].label}>
        <span aria-hidden="true">{period==='noite'?'☾':'☀'}</span> {LIGHT_PERIODS[period].label}
      </button>
    </div>
    <div className="house-map-stage">
    <div className="world-viewport">
      <div ref={mount} className="world-drawing" onPointerDown={down} onPointerMove={move}
        onPointerUp={e=>up(e)} onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>{if(fingers.current.has(e.pointerId))up(e,true)}}>
        {usePins && <HouseMapPins pins={pins} places={places} pets={props.pets || []} onActivate={activate}/>}
      </div>
      <div className="world-lens" role="group" aria-label="Controles da câmera">
        <button type="button" aria-label="Girar vista à esquerda" title="Girar vista à esquerda" onClick={()=>world.current?.rotate(-1)}>↶</button>
        <button type="button" aria-label="Girar vista à direita" title="Girar vista à direita" onClick={()=>world.current?.rotate(1)}>↷</button>
        <span/>
        <button type="button" aria-label="Afastar casa" onClick={()=>world.current?.zoom(1/1.35)}>−</button>
        <button type="button" aria-label="Aproximar casa" onClick={()=>world.current?.zoom(1.35)}>+</button>
      </div>
    </div>
    {props.sceneActions}
    </div>
    <div className="world-options">
      <button type="button" aria-pressed={fullWalls} onClick={()=>{world.current?.walls(!fullWalls);setWalls(!fullWalls)}}>{fullWalls?'Paredes altas':'Paredes em corte'}</button>
      {resident && !editing && <button type="button" aria-pressed={following} onClick={()=>{world.current?.setFollowing(!following);setFollowing(!following);setOverview(false)}}>{'Seguir '+resident.name}</button>}
      <button type="button" ref={expandButton} aria-pressed={expanded} onClick={()=>expand(!expanded)}>{expanded?'Reduzir tela':'Tela cheia'}</button>
      <button type="button" onClick={onFlat}>Planta 2D</button>
      {models && <button type="button" aria-disabled={!models.count || models.busy}
        onClick={()=>{if(models.count && !models.busy)world.current?.reloadModels()}}>Recarregar modelos</button>}
      <small role="status" aria-atomic="true" style={models?{flexBasis:'100%',padding:'0 8px 3px'}:undefined}>{models && (
        models.busy?'Recarregando modelos…':models.count===0?'Todos os móveis em cena estão carregados.':
          models.count===1?'1 móvel em versão leve.':models.count+' móveis em versão leve.'
      )}</small>
    </div>
  </section>
}
