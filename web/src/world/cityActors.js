import * as T from 'three'
import { CITY_PLACES, cityPath, nearestCityWalkable } from '../render/cityMap.js'
import { createPetModel } from './petModel3d.js'
import { anatomy } from './petModels/anatomy.js'
import { createCityPetStop, createCityStopFoley } from './cityPetStop.js'
import { sampleWalk } from './cityWalkMotion.js'
import { figureWorkshop } from './cityFigures.js'
import { advanceTraffic, hasGreen, carOnCrosswalk } from './cityTraffic.js'
import { curb } from './cityStreets.js'
import {placeScenePet,usesPawTravel} from './petSceneTravel.js'

const pi=Math.PI
const leashSide=.36,leashLead=.31
const cameraSide=(sin,cos)=>.39*cos-.92*sin
// Shared with the canvas city so the fallback can resume at the same gate.
const positionKey='casal.city.position'
let memoryCell=null
function restoredCell(home) {
  let saved=memoryCell
  try{saved=JSON.parse(localStorage.getItem(positionKey)||'null') || saved}catch{}
  if(!Array.isArray(saved) || saved.length!==2 || !saved.every(Number.isInteger))return home
  return nearestCityWalkable(...saved)
}
function saveCell(pose){
  const cell=cellAt(pose)
  if(memoryCell?.[0]===cell[0] && memoryCell?.[1]===cell[1])return
  memoryCell=cell
  try{localStorage.setItem(positionKey,JSON.stringify(cell))}catch{}
}
function futurePosition(pose,seconds,speed){
  let x=pose.x,z=pose.z,remaining=seconds*speed
  for(const [col,row] of pose.route){
    const dx=col+.5-x,dz=row+.5-z,length=Math.hypot(dx,dz)
    if(length>remaining){x+=dx*remaining/length;z+=dz*remaining/length;break}
    x+=dx;z+=dz;remaining-=length
  }
  return {x,z}
}
const smoothTurn=(yaw,to,dt)=>yaw+Math.atan2(Math.sin(to-yaw),Math.cos(to-yaw))*(1-Math.exp(-dt*13))
const cellAt=({x,z})=>nearestCityWalkable(Math.floor(x),Math.floor(z))
const atCell=([x,z])=>({x:x+.5,z:z+.5,yaw:0,route:[],moving:false})
const crossings=(x,z)=>x>=10 && x<12 || z>=8 && z<10
const floorHeight=(x,z)=>crossings(x,z) ? .038 : curb
function setPath(walker,target){
  const path=cityPath(cellAt(walker),target),last=path.at(-1)
  if(!last || last[0]!==target[0] || last[1]!==target[1])return false
  walker.route=path
  return true
}
function step(walker,dt,speed){
  let budget=dt*speed
  walker.moving=false
  while(walker.route.length && budget>0){
    const [x,z]=walker.route[0],dx=x+.5-walker.x,dz=z+.5-walker.z
    const left=Math.hypot(dx,dz)
    if(left>.00001){
      const distance=Math.min(budget,left)
      walker.x+=dx*distance/left;walker.z+=dz*distance/left
      walker.yaw=smoothTurn(walker.yaw,Math.atan2(dx,dz),dt)
      budget-=distance;walker.moving=true
    }
    if(left<=.00001 || Math.abs(walker.x-x-.5)+Math.abs(walker.z-z-.5)<.00001)walker.route.shift()
    else break
  }
}
function followPose(sample,side,behind=0){
  const s=Math.sin(sample.yaw),c=Math.cos(sample.yaw)
  return {...sample,x:sample.x+side*c-behind*s,z:sample.z-side*s-behind*c}
}
// Average the camera-facing leash offset over the next few pavement segments.
// A partial window at the end gives the remaining weight to the door pose.
function upcomingPetOffset(track){
  const lookAhead=1.6
  let x=track.x,z=track.z,covered=0,offsetX=0,offsetZ=0
  for(const [col,row] of track.route){
    const dx=col+.5-x,dz=row+.5-z,length=Math.hypot(dx,dz)
    if(length===0)continue
    const span=Math.min(length,lookAhead-covered)
    const sin=dx/length,cos=dz/length,side=leashSide*Math.sign(cameraSide(sin,cos))
    offsetX+=span*(side*cos+leashLead*sin)
    offsetZ+=span*(-side*sin+leashLead*cos)
    covered+=span
    if(covered>=lookAhead)break
    x=col+.5;z=row+.5
  }
  return covered?{x:offsetX/covered,z:offsetZ/covered,weight:covered/lookAhead}:null
}
function putActor(actor,pose,dt,time,speed,reduced,immediate=false){
  actor.root.position.set(pose.x,floorHeight(pose.x,pose.z),pose.z)
  actor.root.rotation.y=immediate?pose.yaw:smoothTurn(actor.root.rotation.y,pose.yaw,dt)
  actor.pose(pose.moving,dt,time,speed,reduced)
}
const npcRoutes=[
  ['casa','petshop','mercado'],['fliperama','praca','missoes'],['mercado','fliperama','petshop'],
]
const clothes=[
  {skin:'#ae7758',top:'social',top_color:'#c38454',bottom_color:'#515d53',hair_style:'curto'},
  {skin:'#deb18d',top:'vestido',top_color:'#a55b64',hair_style:'coque',hair_color:'#49372d'},
  {skin:'#8a5c45',top_color:'#599390',bottom:'short',bottom_color:'#a48b65',hair_style:'afro'},
]
const streets=[
  {axis:'x',lane:9.5,dir:1,max:22,gate:9.0,start:2.2,color:'#a35744',speed:1.62},
  {axis:'x',lane:8.5,dir:-1,max:22,gate:13.0,start:19.5,color:'#b5c6bb',speed:1.49},
  {axis:'z',lane:10.5,dir:1,max:18,gate:7.0,start:1.8,color:'#c4a462',speed:1.42},
  {axis:'z',lane:11.5,dir:-1,max:18,gate:11.0,start:14.3,color:'#648aa8',speed:1.54},
]

export function createCityActors(scene,foley,inFrame=()=>true){
  const workshop=figureWorkshop(),root=new T.Group()
  root.name='Moradores e trânsito';scene.add(root)
  const placeByCode=new Map(CITY_PLACES.map(place=>[place.code,place]))
  const player=atCell(restoredCell(placeByCode.get('casa').door))
  player.yaw=.61
  const npcs=npcRoutes.map((stops,i)=>{
    const walker=atCell(nearestCityWalkable(...[[3,10],[12,2],[20,7]][i]))
    const model=workshop.person(clothes[i],'Pedestre '+(i+1))
    model.root.scale.setScalar(.81+i*.032);root.add(model.root)
    return {walker,model,stops,index:1,pause:.6+i*.73,speed:.62+i*.051}
  })
  const cars=streets.map((street,i)=>{
    const model=workshop.car(street.color,i===1 || i===3);root.add(model.root)
    return {...street,model,position:street.start,velocity:street.speed}
  })
  const lineData=new Float32Array(9*3),lineGeo=new T.BufferGeometry()
  lineGeo.setAttribute('position',new T.BufferAttribute(lineData,3).setUsage(T.DynamicDrawUsage))
  const lineMat=new T.LineBasicMaterial({color:'#816746'}),leash=new T.Line(lineGeo,lineMat)
  leash.frustumCulled=false;root.add(leash)
  let state={},mine,mineKey,partner,partnerKey,pet,destination=null,lastRun=null
  let lastPose={...player},hadFrame=false,oldX=player.x,oldZ=player.z
  const stopPose=createCityPetStop()
  const soundPose=foley && createCityStopFoley(foley)
  const collarWorld=new T.Vector3(),handWorld=new T.Vector3()
  const wrist=new T.Vector3(0,-.29,.027),wristDirection=wrist.clone().normalize()
  const handDirection=new T.Vector3(),handRotation=new T.Quaternion()
  const walkingArms=[new T.Quaternion(),new T.Quaternion()]
  let restoreArms=false
  function bringHandsTogether(weight) {
    // Both wrists can reach the same point ahead of the chest without
    // stretching an arm. The walking pose resumes on the following frame.
    for(const [index,arm] of arms.entries()){
      walkingArms[index].copy(arm.quaternion)
      const forward=.19
      const down=-Math.sqrt(wrist.lengthSq()-arm.position.x**2-forward**2)
      handDirection.set(-arm.position.x,down,forward).normalize()
      handRotation.setFromUnitVectors(wristDirection,handDirection)
      arm.quaternion.slerp(handRotation,weight)
    }
    restoreArms=true
  }
  const headAnchor=new T.Vector3(),spineAnchor=new T.Vector3(),spineWorld=new T.Vector3()
  let petRig,head,spine,arms=[]
  let petOffsetX=0,petOffsetZ=0,previewX=0,previewZ=0
  const stride={}
  let previousPetFrame=null
  let onArrival,nearSide=1,sideTarget=1
  const amber=new T.Color('#d58631'),green=new T.Color('#65b994'),red=new T.Color('#c65b45')
  const lampGeometry=new T.SphereGeometry(.041,8,6),signalMaterials=[]
  for(const [x,z,axis,yaw] of [[8.95,10.12,'x',-pi/2],[12.14,6.96,'z',pi]]){
    const housing=new T.Group();housing.position.set(x,0,z);housing.rotation.y=yaw;root.add(housing)
    for(let i=0;i<3;i++){
      const material=new T.MeshBasicMaterial({color:'#364440'})
      const lens=new T.Mesh(lampGeometry,material)
      lens.position.set(0,1.325+i*.088,.064);housing.add(lens);signalMaterials.push({material,axis,i})
    }
  }
  function setState(next){
    if(!!next.walk!==!!state.walk){destination=null;player.route=[]}
    if(next.walk && !state.walk)saveCell(player)
    if(!next.walk && state.walk){
      Object.assign(player,atCell(restoredCell(placeByCode.get('casa').door)))
    }
    if(next.pet?.id!==state.pet?.id || next.walk?.id!==state.walk?.id)foley?.setTarget(null)
    if(next.pet?.id!==state.pet?.id || next.pet?.species!==state.pet?.species ||
      next.walk?.id!==state.walk?.id || next.walk?.progress?.leg?.departed_at!==state.walk?.progress?.leg?.departed_at)
      previousPetFrame=null
    state=next;onArrival=next.onEnter
    const key=JSON.stringify(next.avatar||{})
    if(key!==mineKey){
      mine?.dispose();mine=workshop.person(next.avatar||{},'Avatar');root.add(mine.root);mineKey=key
      arms=mine.root.getObjectsByProperty('name','Braço')
      restoreArms=false
    }
    const partnerSig=next.partnerAvatar || next.partnerName ? JSON.stringify([next.partnerAvatar,next.partnerName]):''
    if(partnerSig!==partnerKey){
      partner?.dispose();partner=null;partnerKey=partnerSig
      if(partnerSig){partner=workshop.person(next.partnerAvatar||{},next.partnerName||'Companhia');root.add(partner.root)}
    }
    if(next.pet && !pet){pet=createPetModel(next.pet,{detail:'scene'});pet.root.scale.setScalar(.76);root.add(pet.root)}
    else if(!next.pet && pet){pet.dispose();pet=null;petRig=null;head=null;spine=null}
    leash.visible=!!pet && !['passaro','dragao'].includes(next.pet?.species)
  }
  function go(place,cell){
    if(state.walk){
      if(place)state.onPlanStop?.(place.code)
      return false
    }
    const target=place?place.door:cell
    if(!target || !setPath(player,target))return false
    destination=place
    return true
  }
  function streetLife(dt,time,reduced,group,reset){
    for(const n of npcs){
      if(!n.walker.route.length){
        n.pause-=dt
        if(n.pause<=0){
          const goal=placeByCode.get(n.stops[n.index])
          setPath(n.walker,goal.door);n.index=(n.index+1)%n.stops.length;n.pause=2.4+n.index*.95
        }
      }
      if(carOnCrosswalk(n.walker,cars))n.walker.moving=false
      else step(n.walker,dt,n.speed)
      putActor(n.model,followPose(n.walker,.19),dt,time,n.speed,reduced)
    }
    const pedestrians=[...group,...npcs.map(n=>n.model.root.position)]
    for(const horizon of [.45,1.05,1.65,2.25]){
      for(const n of npcs)pedestrians.push(futurePosition(n.walker,horizon,n.speed))
    }
    advanceTraffic(cars,pedestrians,dt,time,reset)
    for(const {material,axis,i} of signalMaterials){
      const phase=time%24,open=hasGreen(axis,time),next=axis==='x'?9.4:21.4
      const warn=open && next-phase<1.5
      material.color.set(i===2 && !open?red:i===1 && warn?amber:i===0 && open && !warn?green:'#35413d')
    }
    for(const car of cars){
      car.model.root.visible=car.position>=.60 && car.position<=car.max-.60
      car.model.root.position.set(car.axis==='x'?car.position:car.lane,.035,car.axis==='z'?car.position:car.lane)
      car.model.root.rotation.y=car.axis==='x'?car.dir*pi/2:car.dir===1?0:pi
    }
  }
  function update(dt,time,now,reduced){
    if(!mine)return lastPose
    const run=state.walk
    if(!run){
      if(carOnCrosswalk(player,cars))player.moving=false
      else step(player,dt,1.85)
      saveCell(player)
    }
    const pose=run?sampleWalk(run,now):player
    const immediate=!hadFrame || !!run!==!!lastRun
    const speed=dt>0?Math.min(3,Math.hypot(pose.x-oldX,pose.z-oldZ)/dt):0
    if(restoreArms){
      arms.forEach((arm,index)=>arm.quaternion.copy(walkingArms[index]))
      restoreArms=false
    }
    putActor(mine,pose,dt,time,speed,reduced,immediate)
    // Keep the small animal on the camera-facing side as the path turns.
    const dot=cameraSide(Math.sin(pose.yaw),Math.cos(pose.yaw))
    if(Math.abs(dot)>.23)sideTarget=Math.sign(dot)
    nearSide=immediate?sideTarget:nearSide+(sideTarget-nearSide)*(1-Math.exp(-dt*5))
    if(partner){
      const partnerPose=followPose(run?sampleWalk(run,now,620):pose,-.305*nearSide,.55)
      putActor(partner,partnerPose,dt,time,speed,reduced,immediate)
    }
    const visit=stopPose(run,now,state.pet?.species,reduced)
    if(pet){
      const track=run?sampleWalk(run,now,120):pose
      // Leave space along the pavement at the market entrance, outside the awning.
      const atMarket=run && !run.progress?.leg && track.place==='mercado'
      const beside=followPose(track,atMarket?-.56:leashSide*nearSide,atMarket ? .30 : -leashLead)
      const settle=immediate || !petRig?1:1-Math.exp(-dt*9)
      petOffsetX+=(beside.x-track.x-petOffsetX)*settle
      petOffsetZ+=(beside.z-track.z-petOffsetZ)*settle
      const freePaws=!run && !reduced && usesPawTravel(state.pet.species,'andar')
      const preview=freePaws && track.route.length?upcomingPetOffset(track):null
      if(preview){
        previewX+=(preview.x-previewX)*settle
        previewZ+=(preview.z-previewZ)*settle
      }else{
        previewX=petOffsetX;previewZ=petOffsetZ
      }
      const weight=preview?.weight || 0
      const x=track.x+T.MathUtils.lerp(petOffsetX,previewX,weight)
      const z=track.z+T.MathUtils.lerp(petOffsetZ,previewZ,weight)
      const dx=x-pet.root.position.x,dz=z-pet.root.position.z
      const distance=Math.hypot(dx,dz)
      const facing=freePaws && track.moving && !immediate && distance>.00001
        ? Math.atan2(dx,dz) : track.yaw+visit.yaw
      const yaw=immediate?facing:smoothTurn(pet.root.rotation.y,facing,dt)
      const action=track.moving?'andar':visit.action
      // A server clock correction can jump a shared walk ahead in one frame.
      const tracking=!immediate && !reduced && previousPetFrame!==null && dt>0 &&
        now>=previousPetFrame && now-previousPetFrame<=150 && usesPawTravel(state.pet.species,action) &&
        (!run || distance<=2.1*dt+.00001)
      const startX=pet.root.position.x,startZ=pet.root.position.z,startYaw=pet.root.rotation.y
      // Resolve lift and touchdown between display frames on the free route.
      const steps=tracking && freePaws?T.MathUtils.clamp(Math.round(dt*60),1,4):1
      for(let i=1;i<=steps;i++){
        const t=i/steps
        const px=T.MathUtils.lerp(startX,x,t),pz=T.MathUtils.lerp(startZ,z,t)
        const travel=placeScenePet(pet.root,px,floorHeight(px,pz),pz,T.MathUtils.lerp(startYaw,yaw,t),tracking && stride)
        pet.update(state.pet,action,time-dt*(1-t),dt/steps,reduced,travel)
      }
      previousPetFrame=reduced || dt<=0?null:now
      soundPose?.(run,state.pet,action,inFrame(x,z))
      // A species/accessory swap replaces the skinned assembly inside the same root.
      if(petRig!==pet.root.children[0]){
        petRig=pet.root.children[0]
        head=petRig.getObjectByName('cabeca')
        spine=petRig.getObjectByName('tronco')
        const spec=anatomy[state.pet.species] || anatomy.gato
        // Dorsal point of the neck band in petModels/accessories.js.
        headAnchor.set(0,-.40*spec.size[1],-1.17*spec.size[2])
        spineAnchor.copy(headAnchor).add(head.userData.bind).sub(spine.userData.bind)
      }
      if(head){head.rotation.x+=visit.pitch;head.rotation.z+=visit.tilt}
      if(leash.visible){
        const transfer=run || reduced || immediate?0:1-T.MathUtils.smoothstep(Math.abs(nearSide),.25,.95)
        if(transfer>0)bringHandsTogether(transfer)
        const hand=arms[nearSide>=0?1:0]
        hand.localToWorld(handWorld.copy(wrist))
        head.localToWorld(collarWorld.copy(headAnchor))
        spine.localToWorld(spineWorld.copy(spineAnchor))
        collarWorld.lerp(spineWorld,.42)
        for(let i=0;i<9;i++){
          const t=i/8,bow=.10*transfer*Math.sin(pi*t)
          const x=T.MathUtils.lerp(handWorld.x,collarWorld.x,t)+Math.sin(mine.root.rotation.y)*bow
          const z=T.MathUtils.lerp(handWorld.z,collarWorld.z,t)+Math.cos(mine.root.rotation.y)*bow
          const y=T.MathUtils.lerp(handWorld.y,collarWorld.y,t)-.092*Math.sin(pi*t)
          lineData.set([x,Math.max(floorHeight(x,z)+.014,y),z],3*i)
        }
        lineGeo.attributes.position.needsUpdate=true
      }
    }
    const group=[mine.root.position]
    if(partner)group.push(partner.root.position)
    if(pet)group.push(pet.root.position)
    for(const horizon of [.45,1.05,1.65,2.25]){
      const future=run?sampleWalk(run,now+horizon*1000):futurePosition(player,horizon,1.85)
      group.push(future)
      if(pet)group.push(followPose({...future,yaw:future.yaw??pose.yaw},.36*nearSide,-.31))
    }
    streetLife(dt,time,reduced,group,immediate || Math.hypot(pose.x-oldX,pose.z-oldZ)>1.4)
    oldX=pose.x;oldZ=pose.z;lastPose={x:pose.x,z:pose.z,yaw:pose.yaw,moving:pose.moving}
    hadFrame=true;lastRun=run
    if(!run && destination && !player.route.length){
      const place=destination;destination=null;onArrival?.(place)
    }
    return lastPose
  }
  function dispose(){
    foley?.dispose()
    if(!state.walk)saveCell(player)
    lampGeometry.dispose();for(const entry of signalMaterials)entry.material.dispose()
    destination=null;pet?.dispose();mine?.dispose();partner?.dispose()
    for(const {model} of [...cars,...npcs])model.dispose()
    lineGeo.dispose();lineMat.dispose();workshop.dispose();root.removeFromParent();root.clear()
  }
  return {root,setState,go,update,dispose,get pose(){return lastPose}}
}
