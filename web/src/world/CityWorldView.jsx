import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CITY_PLACES, cityStopAvailable } from '../render/cityMap.js'
import { createCityScene } from './cityScene.js'
import Icon from '../components/Icon'
import { consumeMapTap } from '../lib/mapTap'
import './cityWorld.css'

const center=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)

export default function CityWorldView(props){
  const host=useRef(null),engine=useRef(null),latest=useRef(props)
  const pins=useRef(new Map())
  const fingers=useRef(new Map()),gesture=useRef(null)
  const [mode,setMode]=useState(props.walk?'follow':'overview')
  const [failed,setFailed]=useState(false),[identity,setIdentity]=useState(null)
  const hold=useRef(null),identified=useRef(null)
  function identify(place,kind='focus'){
    const key=place?place.code+'/'+kind:''
    if(identified.current===key)return
    identified.current=key;setIdentity(place?{place,kind}:null)
  }
  latest.current=props
  useLayoutEffect(()=>{
    const canvas=document.createElement('canvas')
    canvas.tabIndex=0
    canvas.setAttribute('aria-label','Bairro em 3D. Toque para caminhar ou escolher um lugar. Arraste para girar. Use dois dedos para deslocar e ajustar o zoom. Use as setas para andar e Enter na porta para selecionar.')
    host.current.prepend(canvas)
    let alive=true,world
    const fail=()=>{
      if(!alive)return
      engine.current=null;setFailed(true);latest.current.onFallback?.()
    }
    try{
      world=createCityScene(canvas,fail,identify,(code,x,y)=>{
        const pin=pins.current.get(code)
        if(pin){pin.style.left=x+'%';pin.style.top=y+'%'}
      });engine.current=world
      world.setState(latest.current)
    }catch{world?.dispose();fail()}
    const key=e=>{
      if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter'].includes(e.key))return
      e.preventDefault();engine.current?.keyboard(e.key)
    }
    canvas.addEventListener('keydown',key)
    return ()=>{
      alive=false;clearTimeout(hold.current);canvas.removeEventListener('keydown',key);world?.dispose();canvas.remove()
      engine.current=null;fingers.current.clear();gesture.current=null
    }
  },[])
  useLayoutEffect(()=>{engine.current?.setState(latest.current)},[props.avatar,props.partnerAvatar,props.partnerName,props.pet,props.walk,props.onPlanStop,props.onEnter,props.onSelectPlace])
  const active=!!props.walk
  useEffect(()=>{setMode(active?'follow':'overview')},[active])
  function view(next){identify(null);engine.current?.view(next);setMode(next)}
  function coords(e){const r=host.current.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}}
  function down(e){
    if(e.button!==0 || !engine.current)return
    clearTimeout(hold.current)
    const p=coords(e);fingers.current.set(e.pointerId,p)
    e.currentTarget.setPointerCapture(e.pointerId)
    const [a,b]=fingers.current.values()
    gesture.current=b?{type:'pinch',point:center(a,b),span:Math.max(1,distance(a,b))}:{type:'tap',origin:p,point:p}
    if(!b)gesture.current.place=CITY_PLACES.find(place=>place.code===e.target.closest('[data-place]')?.dataset.place)
    if(!b)hold.current=setTimeout(()=>{
      if(gesture.current?.type!=='tap')return
      const place=gesture.current.place || engine.current?.pickPlace(p.x,p.y)
      if(place){gesture.current.type='identify';identify(place)}
    },460)
  }
  function free(){
    engine.current?.free()
    setMode(previous=>previous==='overview' || previous==='free-overview'?'free-overview':'free')
  }
  function move(e){
    const world=engine.current,g=gesture.current
    if(!world)return
    const p=coords(e)
    if(!g || !fingers.current.has(e.pointerId)){
      if(e.pointerType==='mouse' && mode!=='place'){
        const code=e.target.closest('[data-place]')?.dataset.place
        const place=code?CITY_PLACES.find(p=>p.code===code):world.pickPlace(p.x,p.y)
        if(place)identify(place,'hover')
        else if(identity?.kind==='hover')identify(null)
      }
      return
    }
    fingers.current.set(e.pointerId,p)
    if(g.type==='pinch'){
      const [a,b]=fingers.current.values()
      if(!a || !b)return
      const c=center(a,b),span=Math.max(1,distance(a,b)),anchor=world.floorPoint(g.point.x,g.point.y)
      free();world.setZoom(span/g.span,c.x,c.y);world.pan(anchor,world.floorPoint(c.x,c.y))
      g.point=c;g.span=span;return
    }
    if((g.type==='tap' || g.type==='identify') && distance(g.origin,p)>5){clearTimeout(hold.current);g.type='orbit';identify(null);free()}
    if(g.type==='orbit')world.orbit(p.x-g.point.x,p.y-g.point.y)
    g.point=p
  }
  function end(e,cancel=false){
    clearTimeout(hold.current)
    const g=gesture.current
    if(!fingers.current.has(e.pointerId))return
    fingers.current.delete(e.pointerId)
    if(!cancel && g?.type==='tap'){
      consumeMapTap(e)
      if(g.place)engine.current?.visit(g.place)
      else {const p=coords(e);engine.current?.tap(p.x,p.y)}
    }
    const [a,b]=fingers.current.values()
    if(b)gesture.current={type:'pinch',point:center(a,b),span:Math.max(1,distance(a,b))}
    else gesture.current=a?{type:'orbit',point:a}:null
  }
  return <section className="city-world" data-view={mode} aria-label="Maquete do bairro">
    <div className="city-world-drawing" ref={host} onPointerDown={down} onPointerMove={move}
      onPointerUp={end} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)}>
      <div className="city-world-pins" role="group" aria-label="Lugares no mapa">
        {CITY_PLACES.map(place=><button key={place.code} type="button" className="city-pin"
          ref={node=>{if(node)pins.current.set(place.code,node);else pins.current.delete(place.code)}}
          data-place={place.code} aria-pressed={active?undefined:props.selectedCode===place.code}
          aria-disabled={!cityStopAvailable(props.walk,place.code)} aria-label={place.name} title={place.name}
          onClick={e=>{if(e.detail===0)engine.current?.visit(place)}}>
          <Icon name={place.icon} size={16}/><span>{place.name}</span>
        </button>)}
      </div>
    </div>
    {failed?<p role="status" className="city-world-fallback">O bairro 3D está indisponível neste aparelho.</p>:
    <div className="city-world-tools" role="group" aria-label="Câmera do bairro">
      <button type="button" aria-pressed={mode==='overview'} onClick={()=>view('overview')}>Ver bairro</button>
      <button type="button" aria-pressed={mode==='follow'} onClick={()=>view('follow')}>{active?'Seguir passeio':'Seguir avatar'}</button>
      <label className="city-world-locator"><span aria-hidden="true">Locais <small>▾</small></span>
      <select aria-label="Localizar lugar no bairro" value="" onChange={e=>{
        const place=CITY_PLACES.find(p=>p.code===e.target.value)
        if(place){engine.current?.focusPlace(place);setMode('place');if(!active)props.onSelectPlace?.(place)}
      }}>
        <option value="" disabled>Locais</option>
        {CITY_PLACES.map(p=><option key={p.code} value={p.code}>{p.name}</option>)}
      </select></label>
      <span className="city-world-zoom">
        <button type="button" aria-label="Afastar bairro" onClick={()=>engine.current?.setZoom(1/1.28)}>−</button>
        <button type="button" aria-label="Aproximar bairro" onClick={()=>engine.current?.setZoom(1.28)}>+</button>
      </span>
    </div>}
    {identity && !failed && (active || identity.place.code!==props.selectedCode) && <p className="city-world-identify" role="status">
      <strong>{identity.kind==='going'?'Indo para ':identity.kind==='near'?'Perto de ':''}{identity.place.name}</strong>
      <span>{identity.place.hint}</span>
      {active && mode==='place' && identity.kind==='focus' &&
        <button type="button" disabled={!cityStopAvailable(props.walk,identity.place.code)} onClick={()=>props.onPlanStop?.(identity.place.code)}>Ir para esta parada</button>}
    </p>}
  </section>
}
