import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,Scene,Vector3} from 'three'
import {CITY_PLACES} from './src/render/cityMap.js'
import {buildHousePlan,findPath} from './src/render/housePlan.js'
import {createCityActors} from './src/world/cityActors.js'
import {advanceResident,createResident} from './src/world/lotResidents.js'
import {updateLotPet} from './src/world/lotWorld.js'
import {createPetModel} from './src/world/petModel3d.js'
import {placeScenePet} from './src/world/petSceneTravel.js'

const dt=1/30

function soleSampler(root) {
  const mesh=root.children[0].children.find(o=>o.isSkinnedMesh)
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes
  const indices=new Map()
  for(let i=0;i<position.count;i++){
    const name=mesh.skeleton.bones[skinIndex.getX(i)].name
    if(!name.startsWith('pe.') || skinWeight.getX(i)<.999)continue
    const lowest=indices.get(name)
    if(lowest===undefined || position.getY(i)<position.getY(lowest))indices.set(name,i)
  }
  assert.equal(indices.size,4)
  return ()=>{
    root.updateMatrixWorld(true)
    return Array.from(indices.values(),i=>mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld))
  }
}

function lotRoute(pet) {
  const plan=buildHousePlan([{code:'sala',x:0,y:0,w:7,h:7,unlocked:true,items:[]}])
  const walk=createResident(plan,pet,0)
  walk.cell=[1,1];walk.x=1.5;walk.z=1.5
  walk.route=findPath(plan,walk.cell,[5,5]).slice(1)
  walk.yaw=Math.atan2(walk.route[0][0]-1,walk.route[0][1]-1)
  walk.waitUntil=100
  const model=createPetModel(pet,{detail:'scene'}),entry={pet,model,stride:{}}
  return {root:model.root,dispose:model.dispose,step(t){
    if(!walk.route.length)return null
    advanceResident(plan,pet,walk,{now:t,dt})
    updateLotPet(entry,walk,t,dt,false,t>dt)
    return walk.action
  }}
}

function cityRoute(pet) {
  const actors=createCityActors(new Scene())
  // The server budgets eight seconds for the eleven cells from home to market.
  const start=Date.UTC(2026,0,1),duration=8
  const walk={id:17,progress:{at:'casa',leg:{from:'casa',to:'mercado',
    departed_at:new Date(start).toISOString(),arrives_at:new Date(start+duration*1000).toISOString()}}}
  actors.setState({pet,walk})
  return {root:actors.root.getObjectByName('Pet '+pet.species),dispose:actors.dispose,step(t){
    if(t>=duration)return null
    actors.update(dt,t,start+t*1000,false)
    return 'andar'
  }}
}

function cityFreeRoute(pet,from,to) {
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const door=CITY_PLACES.find(place=>place.code===from).door
  let actors
  try{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>JSON.stringify(door)}})
    actors=createCityActors(new Scene())
  } finally {
    if(saved)Object.defineProperty(globalThis,'localStorage',saved)
    else delete globalThis.localStorage
  }
  let arrived=false
  const target=CITY_PLACES.find(place=>place.code===to)
  actors.setState({pet,onEnter:place=>{
    assert.equal(place.code,to)
    assert.deepEqual([actors.pose.x,actors.pose.z],target.door.map(n=>n+.5))
    arrived=true
  }})
  assert.ok(actors.go(target))
  const avatar=actors.root.getObjectByName('Avatar')
  return {
    root:actors.root.getObjectByName('Pet '+pet.species),
    heading:()=>avatar.rotation.y,
    dispose:actors.dispose,
    step(t){
      if(arrived)return null
      return actors.update(dt,t,Math.round(t*1000),false).moving?'andar':'parado'
    },
  }
}

function compareRoute(route,pet) {
  const scene=route(pet),baseline=createPetModel(pet,{detail:'scene'})
  const root=scene.root
  const sample=[soleSampler(baseline.root),soleSampler(root)]
  const bucket=()=>({slip:0,contacts:0,frames:0,airborne:0,maxGap:0})
  const stats={reta:[bucket(),bucket()],esquina:[bucket(),bucket()]}
  let previous,previousY,previousYaw,previousAction
  try{
    for(let frame=1;frame<600;frame++){
      const time=frame*dt,action=scene.step(time)
      if(action===null)return stats
      baseline.root.position.copy(root.position)
      baseline.root.rotation.copy(root.rotation)
      baseline.root.scale.copy(root.scale)
      baseline.update(pet,action,time,dt,false)
      const points=sample.map(read=>read())
      const threshold=.0065*root.scale.y
      // Use the same corner frames even when the pet turns to follow its own path.
      const heading=scene.heading?scene.heading():root.rotation.y
      if(frame>10 && action==='andar' && previousAction==='andar'){
        const delta=heading-previousYaw
        const turnRate=Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta)))/dt
        const segment=turnRate>.35?'esquina':'reta'
        for(const [mode,feet] of points.entries()){
          const total=stats[segment][mode]
          total.frames++
          const gap=Math.min(...feet.map(p=>p.y-root.position.y))
          total.maxGap=Math.max(total.maxGap,gap)
          if(gap>threshold)total.airborne++
          for(const [i,p] of feet.entries()){
            const last=previous[mode][i]
            if(p.y-root.position.y>threshold || last.y-previousY>threshold)continue
            total.slip+=Math.hypot(p.x-last.x,p.z-last.z)/dt
            total.contacts++
          }
        }
      }
      previous=points;previousY=root.position.y;previousYaw=heading;previousAction=action
    }
    assert.fail('O pet não terminou o percurso em 20 segundos.')
  } finally {baseline.dispose();scene.dispose()}
}

for(const [scene,route] of [['lote',lotRoute],['cidade (passeio)',cityRoute],
  ['cidade (ida livre)',pet=>cityFreeRoute(pet,'casa','mercado')],
  ['cidade (volta livre)',pet=>cityFreeRoute(pet,'mercado','casa')]]){
  for(const species of ['gato','cachorro']){
    for(const growth of [0,1])test(scene+' / '+species+' / crescimento '+growth+' reduz o deslizamento das solas',t=>{
      const stats=compareRoute(route,{id:1,room_code:'sala',species,growth})
      for(const [segment,[before,after]] of Object.entries(stats)){
        const oldMean=before.slip/before.contacts,newMean=after.slip/after.contacts
        t.diagnostic(segment+' '+oldMean.toFixed(3)+' → '+newMean.toFixed(3)+' células/s; '+
          before.contacts+' / '+after.contacts+' contatos, '+after.airborne+'/'+after.frames+
          ' quadros acima do limiar, altura máxima da sola mais baixa '+after.maxGap.toFixed(4))
        assert.ok(after.frames>=8 && after.contacts>=8 && after.airborne<after.frames/2)
        assert.ok(after.maxGap<.035)
        assert.ok(newMean<oldMean*(scene.includes('livre')?.95:.8))
        if(scene==='cidade (volta livre)'){
          assert.ok(newMean<(segment==='esquina'?.8:.25),'escorregamento em '+segment+': '+newMean)
          assert.ok(after.contacts>=after.frames*.6 && after.airborne<=after.frames*.1,'apoio em '+segment)
        }
      }
    })
  }
}

for(const [from,to] of [['mercado','casa'],['casa','mercado']]){
  test('transferência da guia durante a caminhada '+from+' → '+to,()=>{
    const route=cityFreeRoute({id:1,species:'gato',growth:1},from,to)
    try{
      const group=route.root.parent
      const line=group.children.find(object=>object.isLine)
      const arms=group.getObjectByName('Avatar').getObjectsByProperty('name','Braço')
      const previous=new Vector3(),anchor=new Vector3()
      let peak=0,met=false,restored=false,arrived=false
      for(let frame=0;frame<600;frame++){
        if(route.step(frame*dt)===null){arrived=true;break}
        anchor.fromBufferAttribute(line.geometry.attributes.position,0)
        const hands=arms.map(arm=>arm.localToWorld(new Vector3(0,-.29,.027)))
        assert.ok(hands.some(hand=>hand.distanceTo(anchor)<1e-5))
        if(frame>10){
          peak=Math.max(peak,previous.distanceTo(anchor))
          if(hands[0].distanceTo(hands[1])<.01)met=true
          if(met && arms.every(arm=>Math.abs(arm.rotation.y)<1e-5 &&
            Math.abs(Math.abs(arm.rotation.z)-.065)<1e-5))restored=true
        }
        previous.copy(anchor)
      }
      assert.ok(arrived && met && restored,'chegada, encontro das mãos e retorno à pose de marcha')
      assert.ok(peak<.27,'maior salto da guia em células: '+peak)
    }finally{route.dispose()}
  })
}

test('a volta livre conserva o quadro de chegada e a posição do pet junto à porta',()=>{
  const route=cityFreeRoute({id:1,species:'cachorro',growth:0},'mercado','casa')
  try{
    let frames=0
    while(frames<200 && route.step(frames*dt)!==null)frames++
    assert.equal(frames,179)
    const {x,z}=route.root.position
    assert.ok(Math.hypot(x-7.67572,z-6.19760)<.001,'posição do pet na chegada: '+[x,z])
  }finally{route.dispose()}
})

test('deslocamento usa eixos finais, escala externa e a menor volta entre ±π',()=>{
  const root=new Group(),travel={}
  root.scale.setScalar(.76)
  root.rotation.y=Math.PI-.02
  const yaw=-Math.PI+.03
  const result=placeScenePet(root,.76,0,-.38,yaw,travel)
  assert.equal(result,travel)
  assert.ok(Math.abs(travel.dx-(Math.cos(yaw)+.5*Math.sin(yaw)))<1e-10)
  assert.ok(Math.abs(travel.dz-(Math.sin(yaw)-.5*Math.cos(yaw)))<1e-10)
  assert.ok(Math.abs(travel.dyaw-.05)<1e-10)
})

test('lote recomeça o apoio ao reaparecer, mudar de cômodo, sair da cama ou retomar',()=>{
  let travel,calls=0
  const model={root:new Group(),update(...args){calls++;travel=args[5]}}
  const pet={id:3,species:'cachorro',room_code:'sala'},entry={pet,model,stride:{}}
  const walk={x:1,z:1,yaw:0,action:'andar',restBlend:0,travelled:0}
  function step(expected,{reduced=false,continuous=true}={}){
    walk.x+=.03;walk.travelled+=.03
    updateLotPet(entry,walk,calls*dt,dt,reduced,continuous)
    assert.equal(Boolean(travel),expected)
    if(expected)assert.ok(Math.abs(travel.dx-.03)<1e-10)
  }
  step(false);step(true)
  step(false,{continuous:false});step(true)
  pet.room_code='quarto';step(false);step(true)
  walk.x+=2;step(false);step(true)
  walk.action='dormir';walk.restSpot={x:walk.x,y:.23,z:1};walk.restBlend=1;step(false)
  assert.equal(model.root.position.y,.23)
  walk.action='andar';walk.restBlend=0;step(false);step(true)
  step(false,{reduced:true});step(false);step(true)
  const before=calls
  updateLotPet(entry,null,0,dt,false,true)
  assert.equal(calls,before);assert.equal(model.root.visible,false)
  step(false);step(true)
  walk.action='parado';step(false)
  pet.species='coelho';walk.action='andar';step(false)
})

test('cidade usa uma nova referência após pausa, salto do relógio, troca e movimento reduzido',()=>{
  const actors=createCityActors(new Scene())
  const start=Date.UTC(2026,0,1)
  let now=start+400,time=0,pet={id:1,species:'gato',growth:.4}
  let walk={id:1,progress:{at:'casa',leg:{from:'casa',to:'mercado',
    departed_at:new Date(start).toISOString(),arrives_at:new Date(start+8000).toISOString()}}}
  const reference=createPetModel(pet,{detail:'scene'})
  reference.root.scale.setScalar(.76)
  function step(label,tracking,{delta=dt,gap=1000*dt,reduced=false}={}){
    time+=delta;now+=gap
    actors.update(delta,time,now,reduced)
    const root=actors.root.getObjectByName('Pet '+pet.species)
    const {x,y,z}=root.position
    const travel=placeScenePet(reference.root,x,y,z,root.rotation.y,tracking && {})
    reference.update(pet,'andar',time,delta,reduced,travel)
    const actual=soleSampler(root)(),expected=soleSampler(reference.root)()
    assert.ok(actual.every((p,i)=>p.distanceTo(expected[i])<1e-7),label)
  }
  try{
    actors.setState({pet,walk})
    step('primeira cena',false)
    for(let i=0;i<5;i++)step('passo contínuo',true)
    actors.setState({pet:{...pet},walk:structuredClone(walk)})
    step('atualização equivalente',true)
    step('página oculta',false,{delta:0,gap:600})
    step('primeiro passo após reentrada',false)
    step('quadro atrasado',false,{gap:500})
    step('movimento reduzido',false,{reduced:true})
    step('primeiro quadro normal',false)
    pet={...pet,id:2};actors.setState({pet,walk});step('troca de gato',false)
    pet={...pet,species:'cachorro'};actors.setState({pet,walk});step('troca de espécie',false)
    walk={...walk,id:2};actors.setState({pet,walk});step('troca de passeio',false)
    walk={...walk,serverOffsetMs:3500};actors.setState({pet,walk});step('salto de posição',false)
  } finally {reference.dispose();actors.dispose()}
})
