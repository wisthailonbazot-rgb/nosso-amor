import * as T from 'three'
import { CITY_COLS, CITY_ROWS, CITY_PLACES, cityStopAvailable, cityPlaceAt, nearestCityWalkable } from '../render/cityMap.js'
import { createCityArchitecture } from './cityArchitecture.js'
import { createCityActors } from './cityActors.js'
import { createSceneFoley } from './sceneFoley.js'

const clamp=T.MathUtils.clamp
const limits={x:CITY_COLS,z:CITY_ROWS}

const daylight=new T.Vector3(.42,1.47,1.00).normalize()

export function createCityScene(canvas,onFailure,onIdentify=()=>{},onProject){
  const motionPreference=window.matchMedia('(prefers-reduced-motion: reduce)')
  const reduced=()=>motionPreference.matches
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-10,10,10,-10,.1,100)
  scene.background=new T.Color('#dcdccd')
  const direction=daylight.clone()
  const aim=new T.Vector3(11,.34,9),desired=aim.clone()
  const raycaster=new T.Raycaster(),ndc=new T.Vector2(),hit=new T.Vector3(),plane=new T.Plane(new T.Vector3(0,1,0),-.065)
  let renderer,architecture,actors,sun,ground,ring,observer,resizeObserver
  let width=1,height=1,baseSpan=20,zoom=1,following=false,active=false,disposed=false
  let visible=true,raf=0,lastFrame=-1,elapsed=1,shadowAt=-1,markerUntil=0

  const anchors=new Map(), screen=new T.Vector3()
  let selectPlace,walk
  function cameraUpdate(){
    const h=baseSpan/zoom,w=h*width/height
    camera.left=-w/2;camera.right=w/2;camera.top=h/2;camera.bottom=-h/2
    camera.position.copy(aim).addScaledVector(direction,38)
    camera.lookAt(aim);camera.updateProjectionMatrix();camera.updateMatrixWorld(true)
    if(onProject && !following)for(const [code,anchor] of anchors){
      screen.copy(anchor).project(camera)
      onProject(code,(screen.x+1)*50,(1-screen.y)*50)
    }
  }
  function orbit(dx,dy){
    const yaw=Math.atan2(direction.x,direction.z)-dx*.012
    const pitch=clamp(Math.asin(direction.y)+dy*.008,.28,1.28)
    direction.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch))
    cameraUpdate()
  }
  function resize(){
    width=Math.max(1,canvas.clientWidth);height=Math.max(1,canvas.clientHeight)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,width<630?1.5:1.75))
    renderer.setSize(width,height,false)
    const right=new T.Vector3(daylight.z,0,-daylight.x).normalize()
    const up=new T.Vector3().crossVectors(daylight,right).normalize()
    const projectedW=22.16*Math.abs(right.x)+18.16*Math.abs(right.z)
    const projectedH=22.16*Math.abs(up.x)+18.16*Math.abs(up.z)+2.0*Math.abs(up.y)
    baseSpan=Math.max(projectedH,projectedW*height/width)*1.055
    cameraUpdate()
  }
  function cast(x,y){
    ndc.set(x/width*2-1,1-y/height*2)
    raycaster.setFromCamera(ndc,camera)
    return raycaster.ray
  }
  function floorPoint(x,y){return cast(x,y).intersectPlane(plane,new T.Vector3())}
  function setZoom(factor,x=width/2,y=height/2){
    const prior=floorPoint(x,y)
    zoom=clamp(zoom*factor,.92,7)
    cameraUpdate()
    if(!following && prior)pan(prior,floorPoint(x,y))
  }
  function pan(a,b){
    if(!a || !b)return
    aim.x=clamp(aim.x+a.x-b.x,0,limits.x);aim.z=clamp(aim.z+a.z-b.z,0,limits.z)
    desired.copy(aim);cameraUpdate()
  }
  function view(mode){
    following=mode==='follow';direction.copy(daylight)
    if(following){
      const p=actors.pose;desired.set(p.x,.43,p.z)
      zoom=clamp(baseSpan*width/height/(width<620?6.3:9),1.45,6)
    }else {desired.set(11,.34,9);zoom=1}
    aim.copy(desired);cameraUpdate()
  }
  function setState(props){
    walk=props.walk
    selectPlace=props.onSelectPlace
    actors.setState(props)
    const next=!!props.walk
    if(next!==active){
      active=next;actors.update(0,elapsed,Date.now(),reduced());view(next?'follow':'overview')
      if(ring)ring.visible=false
    }
  }
  function go(place,cell){
    if(place && !active)selectPlace?.(place)
    const ok=actors.go(place,cell)
    if(ok){
      const [x,z]=place?place.door:cell
      ring.position.set(x+.5,.084,z+.5)
      markerUntil=elapsed+1.8;ring.visible=true
    }
  }
  function pickPlace(x,y){
    const ray=cast(x,y)
    const candidates=architecture.hits.filter(entry=>ray.intersectsBox(entry.box)).map(entry=>entry.mesh)
    const surface=raycaster.intersectObjects(candidates,false)[0]
    if(surface)return surface.object.userData.place
    const p=ray.intersectPlane(plane,hit)
    if(!p || p.x<0 || p.z<0 || p.x>=limits.x || p.z>=limits.z)return null
    const col=Math.floor(p.x),row=Math.floor(p.z)
    const plot=cityPlaceAt(col,row),cell=nearestCityWalkable(col,row)
    return CITY_PLACES.find(place=>place.door[0]===col && place.door[1]===row)
      || (plot && (plot.outdoor?p.z<7:col!==cell[0] || row!==cell[1])?plot:null)
  }
  function focusPlace(place){
    following=false
    direction.set(place.code==='mercado'?-.40:.40,.86,place.code==='mercado'?-1:1).normalize()
    const entry=architecture.hits.find(e=>e.place.code===place.code)
    if(entry)entry.box.getCenter(desired)
    else desired.set(place.x+place.w/2,.35,place.y+.60)
    zoom=clamp(baseSpan*width/height/(width<620?6.8:9.9),1.4,6)
    aim.copy(desired);cameraUpdate();onIdentify(place,'focus')
  }
  function visit(place){
    if(!cityStopAvailable(walk,place.code))return
    onIdentify(place,active?'stop':'going')
    go(place)
  }
  function tap(x,y){
    const place=pickPlace(x,y)
    if(place){visit(place);return}
    const p=floorPoint(x,y)
    if(!p || active || p.x<0 || p.z<0 || p.x>=limits.x || p.z>=limits.z)return
    const col=Math.floor(p.x),row=Math.floor(p.z),cell=nearestCityWalkable(col,row)
    if(Math.abs(cell[0]-col)+Math.abs(cell[1]-row)<=1){onIdentify(null);go(null,cell)}
  }
  function keyboard(key){
    const pose=actors.pose,cell=nearestCityWalkable(Math.floor(pose.x),Math.floor(pose.z))
    if(key==='Enter'){
      const place=CITY_PLACES.find(p=>p.door[0]===cell[0] && p.door[1]===cell[1])
      if(place)visit(place)
      return
    }
    const direction={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[key]
    if(!direction || active)return
    go(null,nearestCityWalkable(cell[0]+direction[0],cell[1]+direction[1]))
  }
  let nearby=null,nextCheck=0
  function tick(timestamp){
    if(disposed || document.hidden || !visible)return
    raf=requestAnimationFrame(tick)
    if(lastFrame>=0 && timestamp-lastFrame<32)return
    const dt=lastFrame<0?0:Math.min(.14,(timestamp-lastFrame)/1000)
    lastFrame=timestamp;elapsed+=dt
    try{
      const pose=actors.update(dt,elapsed,Date.now(),reduced())
      if(disposed)return
      if(following && elapsed>=nextCheck){
        nextCheck=elapsed+.35
        const place=CITY_PLACES.find(p=>Math.hypot(pose.x-p.door[0]-.5,pose.z-p.door[1]-.5)<1.20)
        if(place?.code!==nearby){nearby=place?.code;onIdentify(place,'near')}
      }
      if(following){desired.set(pose.x,.43,pose.z);aim.lerp(desired,1-Math.exp(-dt*8));cameraUpdate()}
      if(ring.visible){ring.visible=elapsed<markerUntil;ring.scale.setScalar(1+.09*Math.sin(elapsed*5))}
      if(elapsed-shadowAt>.115){renderer.shadowMap.needsUpdate=true;shadowAt=elapsed}
      renderer.render(scene,camera)
      canvas.dataset.ready='true'
    }catch(error){fail(error)}
  }
  function resume(){
    cancelAnimationFrame(raf);lastFrame=-1
    if(!document.hidden && visible && !disposed)raf=requestAnimationFrame(tick)
  }
  function fail(error){
    if(disposed)return
    dispose();onFailure(error)
  }
  function contextLost(e){e.preventDefault();fail(new Error('Contexto WebGL perdido'))}
  function dispose(){
    if(disposed)return
    disposed=true;cancelAnimationFrame(raf);observer?.disconnect();resizeObserver?.disconnect()
    document.removeEventListener('visibilitychange',resume)
    canvas.removeEventListener('webglcontextlost',contextLost)
    actors?.dispose();architecture?.dispose();sun?.shadow.dispose()
    for(const obj of [ground,ring]){obj?.geometry.dispose();obj?.material.dispose()}
    scene.clear()
    if(renderer){
      const context=renderer.getContext()
      renderer.dispose()
      if(!context.isContextLost())renderer.forceContextLoss()
    }
  }
  try{
    renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'low-power'})
    renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;renderer.shadowMap.autoUpdate=false
    sun=new T.DirectionalLight('#fff0d2',2.55);sun.castShadow=true
    sun.position.set(2,22,16);sun.target.position.set(11,0,9)
    Object.assign(sun.shadow.camera,{left:-16,right:16,top:15,bottom:-15,near:.2,far:44})
    sun.shadow.camera.updateProjectionMatrix();sun.shadow.mapSize.set(1024,1024)
    sun.shadow.bias=-.00035;sun.shadow.normalBias=.012
    scene.add(new T.HemisphereLight('#e4eff9','#c7b797',1.45),sun,sun.target)
    ground=new T.Mesh(new T.PlaneGeometry(200,200),new T.MeshStandardMaterial({color:'#d4d5c6',roughness:1}))
    ground.rotation.x=-Math.PI/2;ground.position.y=-.444;ground.receiveShadow=true;scene.add(ground)
    architecture=createCityArchitecture();scene.add(architecture.root)
    for(const place of CITY_PLACES){
      const entry=architecture.hits.find(hit=>hit.place===place)
      const anchor=entry?entry.box.getCenter(new T.Vector3()):new T.Vector3(18.15,.65,6.48)
      if(entry)anchor.y=entry.box.max.y
      anchors.set(place.code,anchor)
    }
    const projected=new T.Vector3()
    actors=createCityActors(scene,createSceneFoley(canvas),(x,z)=>{
      projected.set(x,.35,z).project(camera)
      return visible && Math.abs(projected.x)<=1 && Math.abs(projected.y)<=1
    })
    ring=new T.Mesh(new T.RingGeometry(.22,.263,32),new T.MeshBasicMaterial({color:'#ffe5a0',depthWrite:false}))
    ring.rotation.x=-Math.PI/2;ring.visible=false;scene.add(ring)
    resize()
    resizeObserver=new ResizeObserver(resize);resizeObserver.observe(canvas)
    if(typeof IntersectionObserver!=='undefined'){
      observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;resume()})
      observer.observe(canvas)
    }
    document.addEventListener('visibilitychange',resume);canvas.addEventListener('webglcontextlost',contextLost)
    resume()
  }catch(error){dispose();throw error}
  return {setState,tap,visit,pickPlace,focusPlace,keyboard,orbit,pan,floorPoint,setZoom,view,free(){following=false},dispose,
    project(x,y,z){const p=new T.Vector3(x,y,z).project(camera);return {x:(p.x+1)*width/2,y:(1-p.y)*height/2}},
    get pose(){return actors.pose},get stats(){return renderer.info.render},get scene(){return scene}}
}
