import * as THREE from 'three'
import { createPetFrameLoop } from '../render/petFrameLoop.js'
import { consumeMapTap } from '../lib/mapTap'
import { acaoDe } from '../render/PetCanvas'
import { createPetModel } from './petModel3d'
import { makeGarden } from './petStageGarden'
import { makeStageCamera } from './petStageCamera'
import { createGardenResolution } from './petStageResolution.js'
import { makeStageProp } from './petStageProps'
import { makeFetchView } from './petStageFetchView'
import { bindBallAim } from './petStageBallAim'
import { contactMap, mountainMap } from './petStageTextures'

const clamp=THREE.MathUtils.clamp
const propItems = new Set(['pet_petisco','pet_racao','pet_sushi','pet_bolo','pet_ossinho',
  'pet_almofada','pet_varinha','pet_bolinha','pet_banho_kit','escovar'])

const yieldToInput = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve=>setTimeout(resolve,0))
// O driver pode reutilizar os shaders em visitas posteriores. Só guardamos a espécie.
const warmedSpecies = new Set()

export async function mountPetStage(canvas, read, fail, signal) {
  if(signal?.aborted) return
  const renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'low-power'})
  const cleanups = []
  let disposed=false, readyToDraw=false, loop=null, elapsed=0, poseTime=0
  function dispose() {
    if(disposed) return
    disposed=true
    signal?.removeEventListener('abort',dispose)
    loop?.dispose()
    for(const cleanup of cleanups.reverse()) cleanup()
    renderer.dispose()
    // O contexto pertence exclusivamente a esta montagem.
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss()
  }
  signal?.addEventListener('abort',dispose,{once:true})
  try {
    await yieldToInput()
    if(disposed) return
    renderer.shadowMap.enabled=true
    renderer.shadowMap.type=THREE.PCFShadowMap
    renderer.toneMapping=THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure=1.02
    const scene=new THREE.Scene()
    scene.fog=new THREE.FogExp2('#d7c8a8',0.046)
    const camera=new THREE.PerspectiveCamera(34,1,0.09,60)
    // A foto recebe luz à esquerda. Uma segunda luz suave devolve cor ao focinho.
    scene.add(new THREE.HemisphereLight('#fff2d6','#949477',1.55))
    const sunlight = new THREE.DirectionalLight('#ffddb0',2.65)
    sunlight.position.set(-4.8,5.0,-2.8)
    sunlight.castShadow=true
    sunlight.shadow.mapSize.set(1024,1024)
    Object.assign(sunlight.shadow.camera,{left:-5,right:5,top:4,bottom:-4,near:0.3,far:17})
    sunlight.shadow.camera.updateProjectionMatrix()
    sunlight.shadow.normalBias=0.016
    sunlight.shadow.bias=-0.00035
    sunlight.shadow.radius=2.4
    scene.add(sunlight)
    cleanups.push(()=>sunlight.shadow.dispose())
    const fill=new THREE.DirectionalLight('#f1eadb',0.68)
    fill.position.set(2,2.8,5)
    scene.add(fill)
    cleanups.push(makeGarden(scene,renderer,refresh))

    scene.background=new THREE.Color('#d7c8a8')
    const horizon=new THREE.Mesh(
      new THREE.CylinderGeometry(32,32,36,96,1,true),
      new THREE.MeshBasicMaterial({side:THREE.BackSide,fog:false,toneMapped:false})
    )
    horizon.visible=false
    scene.add(horizon)
    cleanups.push(()=>{horizon.geometry.dispose();horizon.material.dispose()})
    function backdrop(map) {
      if(disposed) {map.dispose(); return}
      map.colorSpace=THREE.SRGBColorSpace
      // An even number of mirrored panels joins both edges, including the seam at 360°.
      map.wrapS=THREE.MirroredRepeatWrapping
      map.repeat.x=4
      map.offset.x=.5
      horizon.material.map=map
      horizon.material.needsUpdate=true
      horizon.visible=true
      cleanups.push(()=>map.dispose())
      refresh()
    }
    new THREE.TextureLoader().load('/cenarios/jardim-serra.webp',backdrop,undefined,()=>{
      if(!disposed) backdrop(mountainMap())
    })
    await yieldToInput()
    if(disposed) return

    const actor=new THREE.Group()
    actor.rotation.y=-0.53
    actor.position.z=0.25
    scene.add(actor)
    const model=createPetModel(read().pet,{detail:'close'})
    cleanups.push(()=>model.dispose())
    model.update(read().pet,'parado',0,0,true)
    model.root.updateMatrixWorld(true)
    const bounds=new THREE.Box3().setFromObject(model.root)
    const size=bounds.getSize(new THREE.Vector3())
    const localHeight=size.y || 0.70
    const dimensions={height:localHeight,front:Math.max(0.26,bounds.max.z)}
    actor.add(model.root)
    // A unidade do modelo é a mesma para as seis espécies e fases de crescimento.
    actor.scale.setScalar(2.05)
    const lens=makeStageCamera(camera,actor,model,localHeight)
    const contact=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({
      map:contactMap(),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,
    }))
    contact.scale.set(Math.max(0.58,size.x*0.98),Math.max(0.88,size.z*0.88),1)
    contact.rotation.x=-Math.PI/2
    contact.position.y=0.005
    actor.add(contact)
    cleanups.push(()=>{contact.geometry.dispose();contact.material.map.dispose();contact.material.dispose()})
    const marker=new THREE.Mesh(new THREE.RingGeometry(0.12,0.142,36),new THREE.MeshBasicMaterial({
      color:'#fff1c7',transparent:true,opacity:0.84,depthWrite:false,
    }))
    marker.rotation.x=-Math.PI/2
    marker.visible=false
    scene.add(marker)
    cleanups.push(()=>{marker.geometry.dispose();marker.material.dispose()})
    let item=null,itemCode=null,itemStart=0,lastEvent=null
    cleanups.push(()=>item?.dispose())

    const movement=window.matchMedia('(prefers-reduced-motion: reduce)')
    const touchScreen=window.matchMedia('(pointer: coarse)')
    const point=new THREE.Vector2(), ray=new THREE.Raycaster()
    const floor=new THREE.Plane(new THREE.Vector3(0,1,0),0)
    const hit=new THREE.Vector3()
    const dest=new THREE.Vector3()
    const toyAnchor=new THREE.Group()
    toyAnchor.scale.copy(actor.scale)
    scene.add(toyAnchor)
    const throwFrom=new THREE.Vector3(), throwTo=new THREE.Vector3()
    let destination=false,called=false,pendingPoint=null
    let speed=0,nextWander=3.2,gesture=null,reaction='',reactUntil=0
    const resolution=createGardenResolution()
    let lastSize='', sizeDirty=false, idlePose='parado', turn=actor.rotation.y, markerUntil=0
    let fetchView=null,fetchGame=null
    let wasFetching=false,turningToRest=false
    const stepOrigin=new THREE.Vector3()
    const stride={dx:0,dz:0,dyaw:0}
    let initialYaw=0
    const sole=new THREE.Vector3()
    let hopRig,heel
    const back=new THREE.Vector3()
    const touchRay=new THREE.Ray(), inversePose=new THREE.Matrix4()
    const nearPet=bounds.clone().expandByScalar(0.14)
    const pointerTarget=new THREE.Vector3(), attentionLocal=new THREE.Vector3()
    let pointerUntil=0, pointing=false, reactionKey=0
    const wallTime=()=>performance.now()/1000
    cleanups.push(()=>fetchView?.dispose())

    function lookAt(target,weight=1) {
      if(!model.setAttention) return
      if(target) {
        model.setAttention(model.root.worldToLocal(attentionLocal.copy(target)),weight)
        pointing=true
      } else if(pointing) {
        model.setAttention(null)
        pointing=false
      }
    }

    function resize() {
      const w=canvas.clientWidth,h=canvas.clientHeight
      if(!w || !h) return
      const dpr=resolution.ratio(w,h,window.devicePixelRatio)
      const game=read().playGame
      const key=[w,h,!!game].join('/')
      const layoutChanged=key!==lastSize
      if(!layoutChanged && dpr===renderer.getPixelRatio()) return
      renderer.setDrawingBufferSize(w,h,dpr)
      if(!layoutChanged) return
      lastSize=key
      lens.layout(w/h,!!game)
      game?.setWidth((lens.wide.z-1.32)*0.296*camera.aspect-0.17)
      constrain(actor.position,true)
      constrain(dest,called)
      refresh()
    }
    function constrain(v,manual=false) {
      // Reservar a margem larga para o passeio espontâneo. No chamado a pata
      // pode chegar ao ponto visível junto à borda da câmera.
      v.z=clamp(v.z,manual?-2.55:-0.95,manual?lens.wide.z-2.5:0.98)
      const half=(lens.wide.z-v.z)*Math.tan(THREE.MathUtils.degToRad(camera.fov*0.5))*camera.aspect
      const side=v.z < -1.05 ? 1.12 : manual ? 2.3 : 1.4
      const margin=Math.max(0.12,half-(manual?0.12:0.60))
      v.x=clamp(clamp(v.x,lens.wide.x-margin,lens.wide.x+margin),-side,side)
      return v
    }
    function chooseTarget(p,call) {
      dest.copy(constrain(p,call))
      turningToRest=false
      called=call
      destination=true
      if(call) {
        marker.position.set(dest.x,0.013,dest.z)
        markerUntil=wallTime()+Math.max(1.6,actor.position.distanceTo(dest)/1.45+0.72)
        if(movement.matches) {
          actor.position.copy(dest)
          destination=false
        }
      }
    }
    function sync(pet) {
      const code=pet.prop || pet.action
      const key=[pet.actionKey ?? '',code ?? ''].join('/')
      if(key===lastEvent) return
      lastEvent=key
      if(code==='chamar') {
        chooseTarget(pendingPoint || new THREE.Vector3(0,0,0.86),true)
        pendingPoint=null
        reactUntil=0
      }
      if(code && code!=='chamar') {
        destination=false
        turningToRest=false
        speed=0
        turn=-0.58
        nextWander=elapsed+4.7
      }
      const next=propItems.has(code)?code:null
      if(next!==itemCode) {
        item?.dispose()
        item=next?makeStageProp(next):null
        if(item) (next==='pet_bolinha'?toyAnchor:actor).add(item.root)
        itemCode=next
      }
      itemStart=elapsed
      if(next==='pet_bolinha') {
        const side=actor.position.x>0?-1:1
        throwFrom.copy(actor.position)
        throwFrom.x+=side*0.30
        throwFrom.z+=0.59
        constrain(throwFrom,true)
        throwTo.copy(throwFrom)
        throwTo.x+=side*1.22
        throwTo.z+=0.28
        constrain(throwTo,true)
      }
    }
    function chaseBall(t,dt,reduced) {
      const phase=reduced?0:Math.min(1,t/1.15)
      toyAnchor.position.lerpVectors(throwFrom,throwTo,1-(1-phase)**2)
      item.root.position.set(0,0.01,0)
      const dx=toyAnchor.position.x-actor.position.x, dz=toyAnchor.position.z-actor.position.z
      const gap=Math.hypot(dx,dz)
      turn=Math.atan2(dx,dz)
      const reach=dimensions.front*actor.scale.z+0.12
      if(reduced || t<0.16 || gap<reach+0.035) return 'cheirar'
      const step=Math.min(gap-reach,dt*1.18)
      actor.position.x+=dx/gap*step
      actor.position.z+=dz/gap*step
      return 'correr'
    }
    function updatePose(pet,action,time,dt,reduced,groundedStep) {
      let motion
      if(groundedStep && dt>0 && !reduced) {
        const x=actor.position.x-stepOrigin.x,z=actor.position.z-stepOrigin.z
        const yaw=actor.rotation.y,delta=yaw-initialYaw
        const cos=Math.cos(yaw),sin=Math.sin(yaw)
        stride.dx=(cos*x-sin*z)/actor.scale.x
        stride.dz=(sin*x+cos*z)/actor.scale.z
        stride.dyaw=Math.atan2(Math.sin(delta),Math.cos(delta))
        motion=stride
      }
      model.update(pet,action,time,dt,reduced,motion)
    }
    function hopTravel() {
      const rig=model.root.children[0]
      if(rig!==hopRig) {
        hopRig=rig
        heel=rig?.getObjectByName('pe.traseira.-1')
      }
      if(!heel?.userData.bind) return 1
      // In the paired hop both heels land together. Use the last rendered
      // sole height so the animal covers ground on the hop and rests on contact.
      heel.localToWorld(sole.set(0,-heel.userData.bind.y,0))
      return 2.65*THREE.MathUtils.smoothstep(sole.y,0.012,0.09)
    }
    function advance(dt,reduced,now=wallTime()) {
      const {pet,playGame}=read()
      stepOrigin.copy(actor.position)
      initialYaw=actor.rotation.y
      const fetching=!!(playGame && !pet.action && !pet.prop)
      if(!fetching || !playGame.paused) poseTime+=dt
      const continuous=wasFetching===fetching && fetchGame===playGame
      wasFetching=fetching
      if(fetchGame!==playGame) {
        fetchGame=playGame
        resize()
        if(!playGame && fetchView) {
          fetchView.dispose();fetchView=null
          turn=actor.rotation.y
        }
        destination=false;turningToRest=false;speed=0;markerUntil=0;nextWander=elapsed+3.0
        actor.position.y=0
      }
      fetchView?.resetPose()
      sync(pet)
      if(fetching) {
        lookAt(null)
        if(!fetchView) fetchView=makeFetchView(scene,model,actor)
        const previousPhase=playGame.phase
        playGame.step(dt,reduced)
        const body=playGame.body
        actor.position.set(body.x,body.y,body.z)
        actor.rotation.y=body.yaw
        contact.position.y=0.005-body.y/actor.scale.y
        let action=body.action
        const flying=playGame.profile.mode==='fly' || playGame.profile.mode==='glide'
        const traveling=playGame.phase==='chase' || playGame.phase==='return'
        if(flying && action==='voar') {
          // Estender os apoios antes do pouso; o voo do rig também recolhe as patas.
          if(body.y<0.11) action='andar'
          else if(playGame.profile.mode==='glide') action='planar'
        }
        const footwork=traveling && body.y<0.012 && (action==='andar' || action==='correr' || action==='cheirar')
        const touchingDown=previousPhase==='chase' && playGame.phase==='touch' && body.y<0.012 && stepOrigin.y<0.012
        if(footwork && action==='cheirar' && Math.hypot(body.x-stepOrigin.x,body.z-stepOrigin.z)>0.002) action='andar'
        const rabbit=pet.species==='coelho'
        // The rabbit's pushing hop finishes its displacement after posing the soles.
        const rigStep=(footwork && action!=='cheirar' || touchingDown) && !(rabbit && playGame.phase==='return')
        updatePose(pet,action,poseTime,playGame.paused?0:dt,reduced,
          rigStep && continuous && !playGame.paused)
        fetchView.paint(playGame,reduced,rabbit,playGame.paused?0:dt)
        marker.visible=false
        return
      }
      if(fetchView) fetchView.root.visible=false
      actor.position.y=0;contact.position.y=0.005
      const state=acaoDe(pet)
      const quiet=pet.sick || ['triste','faminto','imundo','sonolento'].includes(pet.mood)
      let action=state
      const hops=pet.species==='coelho' || pet.species==='passaro'
      let travelGain=1
      if(!pet.prop && (!pet.action || pet.action==='chamar')) {
        if(reaction && now<reactUntil) {
          action=reaction
        } else if((called || !quiet) && !reduced) {
          if(!destination && elapsed>nextWander) {
            const z=-0.79+Math.random()*1.50
            chooseTarget(new THREE.Vector3((Math.random()-0.5)*2.55,0,z),false)
          }
          if(destination) {
            const dx=dest.x-actor.position.x,dz=dest.z-actor.position.z
            const gap=Math.hypot(dx,dz)
            if(gap<0.004) {
              destination=false
              nextWander=elapsed+3.9+Math.random()*4
              idlePose=called?'feliz':Math.random()<0.5?'cheirar':'sentar'
              turn=called?0:-0.38
              turningToRest=true
              called=false
              speed=0
            } else {
              turn=Math.atan2(dx,dz)
              const braking=Math.sqrt(2*2.7*gap)
              const pace=Math.min(called?1.72:0.67,braking)
              speed=THREE.MathUtils.damp(speed,pace,6,dt)
              const alignment=Math.max(0,Math.cos(turn-actor.rotation.y))
              if(hops) travelGain=hopTravel()
              const step=Math.min(gap,Math.min(braking,speed)*dt*alignment*travelGain)
              actor.position.x+=dx/gap*step
              actor.position.z+=dz/gap*step
              action=hops?'saltitar':called && step>dt*0.88?'correr':'andar'
            }
          } else if(!pet.action && state==='parado') action=idlePose
        }
      }
      item?.animate(elapsed-itemStart,reduced,dimensions)
      if(itemCode==='pet_bolinha') action=chaseBall(elapsed-itemStart,dt,reduced)
      const delta=turn-actor.rotation.y
      const diff=Math.atan2(Math.sin(delta),Math.cos(delta))
      const pivot=turningToRest && Math.abs(diff)>0.025
      if(!pivot) turningToRest=false
      if(pivot && !reduced) {
        action=hops?'saltitar':'andar'
        if(hops) travelGain=hopTravel()
      }
      const rotation=diff*(reduced?1:1-Math.exp(-dt*7))
      actor.rotation.y+=!reduced && (destination || pivot)
        ? Math.sign(diff)*Math.min(Math.abs(diff),Math.abs(clamp(rotation,-3.8*dt,3.8*dt))*travelGain) : rotation
      if(now<reactUntil && now<pointerUntil) lookAt(pointerTarget)
      else if(called && destination) lookAt(dest)
      else if(now<markerUntil && (!pet.action || pet.action==='chamar')) lookAt(camera.position,0.75)
      else if(now<pointerUntil && !pet.action && !pet.prop) lookAt(pointerTarget,0.6)
      else lookAt(null)
      const localReaction=action===reaction && !pet.prop && !pet.action && now<reactUntil
      const posing=localReaction?{...pet,action,actionKey:reactionKey}:pet
      updatePose(posing,action,poseTime,dt,reduced,
        continuous && (action==='andar' || action==='correr' || action==='saltitar'))
      if(itemCode==='escovar' && item) {
        const spine=model.root.getObjectByName('tronco')
        if(spine) {
          const stroke=reduced?0:Math.sin((elapsed-itemStart)*6)*0.09
          spine.localToWorld(back.set(0.06,0.145,0.07+stroke))
          actor.worldToLocal(back)
          item.root.position.set(back.x,back.y-0.34,back.z)
        }
      }
      marker.visible=now<markerUntil
      if(marker.visible) {
        const pulse=reduced?0:(1+Math.sin(elapsed*6))*0.5
        marker.scale.setScalar(1.05+pulse*0.42)
        marker.material.opacity=reduced?0.85:0.85*Math.min(1,(markerUntil-now)*4)
      }
    }
    function tick(timestamp,deltaMs,frameMs) {
      if(!readyToDraw) return
      try {
        const {closeCamera,playGame,pet}=read()
        const close=!!closeCamera && !playGame
        const reduced=movement.matches
        const detailChanged=resolution.update(close,reduced?0:frameMs,renderer.getPixelRatio())
        if(sizeDirty || detailChanged) {sizeDirty=false;resize()}
        const dt=deltaMs/1000
        elapsed+=dt
        const now=wallTime()
        advance(dt,reduced,now)
        const cameraMoving=lens.track(close,reduced,dt,pet.species,!!playGame)
        renderer.render(scene,camera)
        const fetching=playGame && !pet.action && !pet.prop
        if(cameraMoving || (!reduced && !(fetching && playGame.paused)) ||
            (fetching && !playGame.paused && playGame.phase!=='ready')) return 0
        // Em movimento reduzido a pose e o marcador são estáticos. Acordar
        // apenas quando um deles expira evita desenhar a mesma cena em laço.
        const remaining=Math.min(...[reactUntil,markerUntil,pointerUntil].filter(t=>t>now))
        if(Number.isFinite(remaining)) return Math.max(1,(remaining-wallTime())*1000+1)
      } catch {fail()}
    }
    function refresh() { if(readyToDraw) loop?.refresh() }
    function pointRay(e) {
      const box=canvas.getBoundingClientRect()
      point.set((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2)
      ray.setFromCamera(point,camera)
    }
    cleanups.push(bindBallAim(canvas,()=>{
      const {playGame,arrastando,pet}=read()
      return !arrastando && !pet.action && !pet.prop ? playGame : null
    },(clientX,clientY)=>{
      pointRay({clientX,clientY})
      if(!ray.ray.intersectPlane(floor,hit) || hit.z < -4.5) return null
      return {x:clamp(hit.x,-1.48,1.48),z:clamp(hit.z,-2,1.23)}
    },refresh))
    function react(action,duration,voice=true) {
      destination=false
      turningToRest=false
      speed=0
      nextWander=elapsed+duration+1.8
      turn=-0.22
      if(action!=='carinho' || reaction!==action || wallTime()>=reactUntil) reactionKey++
      reaction=read().pet.sick?'triste':action
      reactUntil=wallTime()+duration
      if(voice) window.casalSound?.('pet',read().pet.species+':'+(read().pet.sick?'doente':'feliz'))
      refresh()
    }
    function down(e) {
      if(gesture || read().arrastando || read().playGame || !e.isPrimary || e.button!==0) return
      pointRay(e)
      const touch=ray.intersectObject(model.root,true)[0]
      if(touch) {
        gesture={kind:'animal',id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,distance:0,moved:false}
        try {canvas.setPointerCapture?.(e.pointerId)} catch { /* contato já terminou */ }
        pointerTarget.copy(touch.point)
        const h=actor.worldToLocal(touch.point).y/localHeight
        const act=h>0.58?'cocar':h<0.31?'rolar':'feliz'
        react(act,act==='rolar'?1.85:1.24)
        pointerUntil=reactUntil
        read().onPoke?.(act)
      } else {
        gesture={kind:'background',id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false,
          target:ray.ray.intersectPlane(floor,hit) && hit.z>=-4.5 ? constrain(hit.clone(),true) : null}
        try {canvas.setPointerCapture?.(e.pointerId)} catch { /* contato já terminou */ }
      }
    }
    function move(e) {
      if(read().arrastando) return
      if(!gesture) {
        if(!model.setAttention || movement.matches || read().playGame || e.buttons || e.pointerType==='touch') return
        pointRay(e)
        inversePose.copy(actor.matrixWorld).invert()
        touchRay.copy(ray.ray).applyMatrix4(inversePose)
        if(touchRay.intersectBox(nearPet,attentionLocal)) {
          pointerTarget.copy(attentionLocal).applyMatrix4(actor.matrixWorld)
          pointerUntil=wallTime()+0.8
          refresh()
        }
        return
      }
      if(gesture.id!==e.pointerId) return
      const gap=Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)
      if(gesture.kind==='background'){
        if(!gesture.moved && gap<=5)return
        gesture.moved=true
        if(!read().playGame){
          lens.orbit(e.clientX-gesture.x,e.clientY-gesture.y)
          refresh()
        }
        gesture.x=e.clientX
        gesture.y=e.clientY
        return
      }
      if(Math.hypot(e.clientX-gesture.startX,e.clientY-gesture.startY)>8) gesture.moved=true
      gesture.x=e.clientX
      gesture.y=e.clientY
      pointRay(e)
      inversePose.copy(actor.matrixWorld).invert()
      touchRay.copy(ray.ray).applyMatrix4(inversePose)
      if(gap>55 || !touchRay.intersectBox(bounds,attentionLocal)) return
      pointerTarget.copy(attentionLocal).applyMatrix4(actor.matrixWorld)
      gesture.distance+=gap
      if(gesture.distance<28) return
      gesture.distance=0
      const award=!gesture.stroked
      react('carinho',1.05,award)
      pointerUntil=reactUntil
      if(award) {gesture.stroked=true;read().onPoke?.('carinho')}
    }
    function up(e) {
      if(gesture?.id!==e.pointerId)return
      const {kind,moved,target,startX,startY}=gesture
      gesture=null
      if(kind==='animal' && !moved && e.type==='pointerup' && !read().arrastando && !read().playGame &&
          Math.hypot(e.clientX-startX,e.clientY-startY)<=8 && read().onInspect) {
        consumeMapTap(e)
        read().onInspect()
      }
      if(kind!=='background' || moved || Math.hypot(e.clientX-startX,e.clientY-startY)>5 || e.type!=='pointerup' || !target || pendingPoint ||
        read().arrastando || read().playGame)return
      pendingPoint=target
      Promise.resolve(read().onCall?.()).then(ok=>{
        if(!ok && pendingPoint===target)pendingPoint=null
      },()=>{if(pendingPoint===target)pendingPoint=null})
    }
    function cancelGesture() {
      const id=gesture?.id
      gesture=null
      if(id!=null && canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id)
    }
    function listen(on,event,handler) {
      on.addEventListener(event,handler)
      cleanups.push(()=>on.removeEventListener(event,handler))
    }
    listen(canvas,'pointerdown',down)
    listen(canvas,'pointermove',move)
    listen(canvas,'pointerup',up)
    listen(canvas,'pointercancel',up)
    listen(canvas,'lostpointercapture',up)
    listen(movement,'change',refresh)
    const observer=new ResizeObserver(()=>{sizeDirty=true;refresh()})
    observer.observe(canvas)
    cleanups.push(()=>observer.disconnect())
    loop=createPetFrameLoop(canvas,tick,touchScreen.matches?30:60,cancelGesture)
    resize()
    advance(0,movement.matches)
    const species=read().pet.species
    if(!warmedSpecies.has(species) && renderer.extensions.has('KHR_parallel_shader_compile')) {
      await renderer.compileAsync(scene,camera)
    }
    if(disposed) return
    warmedSpecies.add(species)
    // O React entrega o relógio ao 3D após desmontar o fallback da brincadeira.
    return {refresh() { readyToDraw=true; loop.refresh() },dispose}
  } catch(error) {
    dispose()
    throw error
  }
}
