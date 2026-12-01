import {
  ACESFilmicToneMapping, Group, PCFShadowMap, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three'
import { cellKey } from '../render/housePlan.js'
import { createLotFurniture } from './lotFurniture.js'
import { createFurnitureLibrary } from './furniture3d.js'
import { createLotArchitecture } from './lotArchitecture.js'
import { createPetModel } from './petModel3d.js'
import { createLotCamera } from './lotCamera.js'
import { createLotLighting, localLightPeriod } from './lotLighting.js'
import { createLotMarkers } from './lotMarkers.js'
import { createFixtureEffects } from './lotFixtureEffects.js'
import {createResidentTraffic} from './lotTraffic.js'
import {createLotCadence} from './lotCadence.js'
import {createSceneFoley} from './sceneFoley.js'
import {placeScenePet,usesPawTravel} from './petSceneTravel.js'

export function updateLotPet(entry,walk,clock,dt,reduced,continuous) {
  const {model,pet}=entry
  model.root.visible=!!walk
  const previous=entry.groundWalk
  entry.groundWalk=null
  if(!walk)return
  const stepDistance=walk.travelled-entry.travelled
  entry.travelled=walk.travelled
  const {x,z,restSpot,restBlend}=walk
  let travel
  if(restBlend>0 && restSpot){
    const lift=.10*Math.sin(restBlend*Math.PI)
    placeScenePet(model.root,x+(restSpot.x-x)*restBlend,restSpot.y*restBlend+lift,
      z+(restSpot.z-z)*restBlend,walk.yaw)
  } else {
    const sameRoom=entry.roomCode===pet.room_code
    entry.roomCode=pet.room_code
    if(!reduced)entry.groundWalk=walk
    // Respawning or snapping to a cell changes position without adding steps
    // to the resident's distance counter.
    const tracking=continuous && previous===walk && sameRoom && !reduced && usesPawTravel(pet.species,walk.action)
      && Math.hypot(x-model.root.position.x,z-model.root.position.z)<=stepDistance+.00001
    travel=placeScenePet(model.root,x,0,z,walk.yaw,tracking && entry.stride)
  }
  model.update(pet,walk.action,clock,dt,reduced,travel)
}

function shellKey(plan,walls) {
  return JSON.stringify([walls,plan.cols,plan.rows,
    plan.rooms.map(r=>[r.code,r.x,r.y,r.w,r.h,r.floor,r.wall]),plan.doors.map(d=>d.key)])
}

export function createLotWorld(canvas,{onFailure}) {
  const renderer=new WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'default'})
  renderer.outputColorSpace=SRGBColorSpace
  renderer.toneMapping=ACESFilmicToneMapping
  renderer.toneMappingExposure=1.0
  renderer.shadowMap.enabled=true
  renderer.shadowMap.autoUpdate=false
  renderer.shadowMap.type=PCFShadowMap
  const scene=new Scene(), view=createLotCamera(), light=createLotLighting(scene)
  const furniture=createFurnitureLibrary({cancellable:true}), markers=createLotMarkers(), fixtures=createFixtureEffects(scene)
  const home=new Group(),movables=new Group(),animals=new Group()
  scene.add(home,movables,animals,markers.root)
  light.setPeriod(localLightPeriod())
  const residents=new Map(),traffic=createResidentTraffic()
  const foley=createSceneFoley(canvas)
  const projected=new Vector3()
  function inFrame(walk) {
    projected.set(walk.x,.35,walk.z).project(view.camera)
    return Math.abs(projected.x)<=1 && Math.abs(projected.y)<=1
  }
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
  let state=null,structure=null,geometryKey='',tilesKey='',partitionsKey='',lastRoom='',quarter=0,walls=false
  let visible=true,dead=false,following=false,overview=false
  const cadence=createLotCadence(window.devicePixelRatio || 1)
  let raf=0,lastFrame=0,clock=0,size=[0,0]
  let lastShadow=-1,refreshShadow=true

  function resize(w,h) {
    const resized=w!==size[0] || h!==size[1]
    const ratio=Math.min(window.devicePixelRatio || 1,cadence.ratio)
    if(ratio!==renderer.getPixelRatio())renderer.setPixelRatio(ratio)
    if(!resized)return
    size=[w,h]
    renderer.setSize(Math.max(1,w),Math.max(1,h),false)
    view.resize(w,h)
  }
  function makeShell() {
    const key=shellKey(state.plan,walls)
    const tileKey=JSON.stringify(state.plan.rooms.map(r=>r.tiles || []))
    const partitions=JSON.stringify(state.plan.rooms.map(r=>r.partitions || []))
    if(key!==geometryKey){
      refreshShadow=true
      structure?.root.removeFromParent()
      structure?.dispose()
      structure=createLotArchitecture(state.plan,{fullWalls:walls,viewQuarter:quarter})
      home.add(structure.root)
      geometryKey=key
      tilesKey=''
      partitionsKey=''
    }
    if(partitions!==partitionsKey){
      structure.setPartitions?.(state.plan.rooms)
      refreshShadow=true
      partitionsKey=partitions
    }
    if(tileKey!==tilesKey) {
      structure.setTiles?.(state.plan.rooms)
      tilesKey=tileKey
    }
  }
  const models=createLotFurniture({library:furniture,parent:movables,place,
    onChange:()=>{refreshShadow=true},onStatus:status=>state?.onModelStatus?.(status)})
  const setItems=models.setItems
  function place(entry) {
    if(!entry.root)return
    const {root,item,room}=entry
    root.position.set(room.x+item.col+item.w/2,0,room.y+item.row+item.d/2)
    if(root.userData.wallMount)root.position.add(root.userData.wallMount)
    root.userData.lotHit={kind:'item',room,item}
  }
  function setResidents() {
    const keep=new Set()
    for(const pet of state.pets) {
      if(!pet.species)continue
      keep.add(pet.id)
      let entry=residents.get(pet.id)
      if(!entry || entry.species!==pet.species){
        if(entry){entry.model.root.removeFromParent();entry.model.dispose()}
        const model=createPetModel(pet,{detail:'scene'})
        entry={species:pet.species,model,pet,stride:{}}
        residents.set(pet.id,entry);animals.add(model.root)
      }
      entry.pet=pet
      entry.model.root.userData.lotHit={kind:'pet',pet}
    }
    for(const [id,e] of residents)if(!keep.has(id)){
      e.model.root.removeFromParent();e.model.dispose();residents.delete(id)
    }
  }
  function setState(next) {
    const previous=state
    if(next.editing || next.activeRoom?.code!==state?.activeRoom?.code ||
      next.pets.find(p=>p.active)?.id!==state?.pets.find(p=>p.active)?.id) foley.setTarget(null)
    const roomChanged=state?.activeRoom?.code!==next.activeRoom?.code
    const changed=state?.plan!==next.plan
    state=next
    if(changed){
      setItems(next.plan,overview && !roomChanged?null:next.activeRoom?.code ?? null)
      makeShell()
      const settings=Object.fromEntries(next.plan.rooms.map(room=>[room.code,Object.fromEntries(
        Object.entries(room.ambience || {}).map(([key,switchState])=>[key,switchState.enabled]),
      )]))
      fixtures.setState(next.plan.rooms,settings)
      refreshShadow=true
    }
    if(roomChanged && !changed)models.setFocus(next.activeRoom?.code ?? null)
    if(previous?.pets!==next.pets)setResidents()
    if(changed || previous?.activeRoom!==next.activeRoom || previous?.editing!==next.editing ||
      previous?.selectedId!==next.selectedId || previous?.hover!==next.hover)markers.update(state)
    const active=state.plan.byCode.get(state.activeRoom?.code)
    const selected=state.activeRoom?.code || 'lote'
    if(selected!==lastRoom){
      lastRoom=selected
      following=false;overview=!state.activeRoom
      view.frame(active || state.activeRoom,state.plan)
    }
  }
  function setOverview(all=false) {
    if(!state)return
    following=false;overview=all
    models.setFocus(all?null:state.activeRoom?.code ?? null)
    view.frame(all ? null : state.activeRoom,state.plan)
  }
  function setFollowing(enabled) {
    following=enabled
    if(following && overview){setOverview(false);following=true}
  }
  function render(now) {
    if(dead || !visible || document.hidden)return
    raf=requestAnimationFrame(render)
    if(!state || !cadence.shouldPaint(now))return
    const elapsed=lastFrame ? now-lastFrame : 33
    const continuous=lastFrame>0 && elapsed>0 && elapsed<=100
    const dt=Math.min(.1,elapsed/1000)
    lastFrame=now;clock+=dt
    try {
      if(renderer.getPixelRatio()!==Math.min(window.devicePixelRatio || 1,cadence.ratio))resize(...size)
      structure?.update(clock,reduced.matches)
      const walkers=traffic.update(state.plan,state.pets,{now:clock,dt,editing:state.editing,routines:state.routines,
        audibleRoom:state.activeRoom?.code ?? null,inFrame,onAudibleTarget:foley.setTarget,onFoley:foley.play,
        onStep:species=>window.casalSound?.('pet-step',species)})
      for(const entry of residents.values()){
        const {pet}=entry
        const walk=walkers.get(pet.id)
        updateLotPet(entry,walk,clock,dt,reduced.matches,continuous)
        if(!walk)continue
        if(following && (pet.active || residents.size===1))view.track(walk.x,walk.z,dt)
      }
      markers.animate(clock)
      fixtures.update(clock,reduced.matches,state.activeRoom?.code)
      const projectionChanged=light.frame(view.center,view.span)
      if(refreshShadow || projectionChanged || clock-lastShadow>=.085){
        renderer.shadowMap.needsUpdate=true;lastShadow=clock;refreshShadow=false
      }
      if (!state.editing && state.onMapPins) {
        const project=(x,z,height)=>{
          projected.set(x,height,z).project(view.camera)
          return {x:(projected.x+1)*size[0]/2,y:(1-projected.y)*size[1]/2}
        }
        const pets=[]
        for(const {pet,model} of residents.values()) {
          if(!model.root.visible)continue
          const {x,y,z}=model.root.position
          const head=project(x,z,y+.8),foot=project(x,z,y)
          pets.push({key:'pet-'+pet.id,head,foot,halfWidth:Math.max(7,(foot.y-head.y)*.8)})
        }
        state.onMapPins(project,pets)
      }
      renderer.render(scene,view.camera)
      if(!canvas.dataset.ready)canvas.dataset.ready='true'
    } catch(error) { stop();onFailure(error) }
  }
  function stop(){cancelAnimationFrame(raf);raf=0;lastFrame=0;cadence.reset()}
  function resume(){stop();if(visible && !document.hidden && !dead)raf=requestAnimationFrame(render)}
  function inView(value){visible=value;resume()}
  function floorAt(x,y){
    const point=view.pointOnFloor(x,y)
    if(!point || !state)return null
    const gx=Math.floor(point.x),gz=Math.floor(point.z),room=state.plan.byCode.get(state.plan.cells.get(cellKey(gx,gz)))
    if(!room || gx<room.x || gx>=room.x+room.w || gz<room.y || gz>=room.y+room.h)return null
    return {roomCode:room.code,col:gx-room.x,row:gz-room.y}
  }
  function hitAt(x,y) {
    const result=view.pick(x,y,[...animals.children,...movables.children,...markers.pickables()].filter(o=>o.visible))
    let object=result?.object
    while(object && !object.userData.lotHit)object=object.parent
    if(!object)return null
    const hit=object.userData.lotHit
    if(hit.kind!=='item')return hit
    const {room,item}=hit
    return {...hit,tile:{roomCode:room.code,
      col:Math.max(item.col,Math.min(item.col+item.w-1,Math.floor(result.point.x-room.x))),
      row:Math.max(item.row,Math.min(item.row+item.d-1,Math.floor(result.point.z-room.y)))}}
  }
  const observer=new ResizeObserver(entries=>{
    const r=entries[0].contentRect
    if(r.width && r.height)resize(r.width,r.height)
  })
  observer.observe(canvas)
  const intersection=window.IntersectionObserver ? new IntersectionObserver(entries=>inView(entries[0].isIntersecting)) : null
  intersection?.observe(canvas)
  const lost=event=>{event.preventDefault();if(!dead){stop();onFailure(new Error('Contexto gráfico interrompido'))}}
  canvas.addEventListener('webglcontextlost',lost)
  document.addEventListener('visibilitychange',resume)
  function dispose(){
    foley.dispose()
    dead=true;stop();observer.disconnect();intersection?.disconnect()
    canvas.removeEventListener('webglcontextlost',lost);document.removeEventListener('visibilitychange',resume)
    for(const e of residents.values()){e.model.root.removeFromParent();e.model.dispose()}
    fixtures.dispose()
    models.dispose()
    structure?.dispose();furniture.dispose();markers.dispose();light.dispose()
    renderer.dispose()
    // React StrictMode mounts twice. Release this context explicitly so repeated
    // visits also stay inside the WebGL context quota on Safari.
    renderer.forceContextLoss()
  }
  function updateCut(next) {
    if(quarter!==next){
      quarter=next
      structure?.setViewQuarter(quarter)
      refreshShadow=true
    }
    return quarter
  }
  resume()
  return {
    setState,setOverview,setFollowing,floorAt,hitAt,reloadModels:models.retry,
    floorPoint:(x,y)=>view.pointOnFloor(x,y),
    pan:(a,b)=>{following=false;view.pan(a,b)},
    zoom:(factor,x,y)=>view.zoom(factor,x,y),
    rotate:step=>updateCut(view.rotate(step)),
    orbit:(dx,dy)=>updateCut(view.orbit(dx,dy)),
    walls:high=>{walls=high;if(state)makeShell()},
    period:key=>{light.setPeriod(key);refreshShadow=true},
    pulse:(x,z)=>markers.pulse(x,z,clock),
    dispose,
  }
}
