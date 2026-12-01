import assert from 'node:assert/strict'
import test from 'node:test'
import {buildHousePlan,canStep,cellKey} from './src/render/housePlan.js'
import {createResidentTraffic} from './src/world/lotTraffic.js'
import {advanceResident,createResident} from './src/world/lotResidents.js'

const room=(code,x,y,w,h,items=[])=>({code,x,y,w,h,items,unlocked:true})
const species=['gato','cachorro','coelho','passaro','capivara','dragao']
const family=species.map((species,i)=>({id:i+1,name:species,species,room_code:'sala',stats:{energy:74}}))
const plan=buildHousePlan([
  room('sala',0,0,7,5,[{id:1,code:'house_sofa',shape:'sofa',col:0,row:0,w:3,d:1}]),
  room('quarto',7,0,5,5,[{id:2,code:'house_caminha_pet',shape:'petbed',col:2,row:2,w:2,d:2}]),
],[{a:'sala',b:'quarto',x:7,y:2,axis:'v'}])

test('as passadas dependem da distância e param com o animal e o editor',()=>{
  const pet=family[0], open=buildHousePlan([room('sala',0,0,12,3)])
  for(const fps of [15,30,60]){
    const walk=createResident(open,pet,0)
    walk.cell=[1,1];walk.x=1.5;walk.z=1.5
    walk.route=[[2,1],[3,1],[4,1],[5,1]]
    walk.waitUntil=10000
    let count=0
    const onStep=s=>{assert.equal(s,'gato');count++}
    for(let tick=0;tick<fps;tick++)advanceResident(open,pet,walk,{now:tick/fps,dt:1/fps,editing:true,onStep})
    assert.equal(count,0)
    for(let tick=0;walk.route.length && tick<fps*8;tick++)advanceResident(open,pet,walk,{now:tick/fps,dt:1/fps,onStep})
    assert.equal(walk.route.length,0)
    assert.equal(count,8)
    for(let tick=0;tick<fps;tick++)advanceResident(open,pet,walk,{now:0,dt:1/fps,onStep})
    assert.equal(count,8)
  }
})

test('seis moradores mantêm células e soleiras livres inclusive num encontro de frente',()=>{
 const traffic=createResidentTraffic(),previous=new Map()
 let minimum=Infinity
 let walkers
 for(let tick=0;tick<3600;tick++){
   walkers=traffic.update(plan,family,{now:tick/30,dt:1/30})
   assert.equal(walkers.size,6)
   assert.equal(new Set([...walkers.values()].map(w=>cellKey(...w.cell))).size,6)
   for(const [id,w] of walkers){
     const before=previous.get(id)
     if(before && cellKey(...before)!==cellKey(...w.cell))assert.ok(canStep(plan,before,w.cell),'travessia fora da porta')
     previous.set(id,w.cell)
     for(const [otherId,other] of walkers){
       if(otherId<=id)continue
       minimum=Math.min(minimum,Math.hypot(w.x-other.x,w.z-other.z))
     }
   }
 }
 assert.ok(minimum>.60,'distância entre os moradores '+minimum)
 for(const w of walkers.values())assert.ok(w.travelled>4,'um morador ficou preso')
})

test('o chamado de outro cômodo percorre a porta e rotinas simultâneas usam seus alvos',()=>{
 const traffic=createResidentTraffic()
 const two=[{...family[0]},{...family[1]}]
 traffic.update(plan,two,{now:0,dt:0})
 two[0].room_code='quarto'
 const first=traffic.update(plan,two,{now:.1,dt:.1}).get(1)
 assert.equal(plan.cells.get(cellKey(...first.cell)),'sala','o chamado teleportou o animal')
 const routines=[
   {id:'cama',status:'active',pet_id:1,room_code:'quarto',item_code:'house_caminha_pet',col:2,row:2,
    approach_col:1,approach_row:2,action:'rest'},
   {id:'cia',status:'active',pet_id:2,room_code:'sala',col:4,row:1,approach_col:4,approach_row:1,action:'company'},
 ]
 let walks
 for(let tick=0;tick<600;tick++)walks=traffic.update(plan,two,{now:.1+tick/30,dt:1/30,routines})
 assert.equal(walks.get(1).action,'dormir')
 assert.equal(walks.get(1).restBlend,1)
 assert.equal(walks.get(1).restSpot.y,.23)
 assert.deepEqual(walks.get(1).cell,[8,2])
 assert.equal(walks.get(2).action,'carinho')
 assert.deepEqual(walks.get(2).cell,[4,1])
})

test('a rotina retoma quando a aproximação volta a ficar livre após sincronizar a casa',()=>{
  const blocked=buildHousePlan(plan.rooms.map(r=>({...r,mess:r.code==='quarto'?[{col:1,row:2}]:[]})),plan.doors)
  const pet=family[0], walk=createResident(blocked,pet)
  const routine={id:'espera',room_code:'quarto',col:2,row:2,approach_col:1,approach_row:2,action:'rest'}
  const sounds=[]
  for(let tick=0;tick<600;tick++){
    advanceResident(tick<60?blocked:plan,pet,walk,{now:tick/30,dt:1/30,routine,onFoley:(_,sound)=>sounds.push(sound)})
    if(tick===59)assert.equal(walk.travelled,0)
  }
  assert.deepEqual(walk.cell,[8,2])
  assert.equal(walk.action,'dormir')
  assert.deepEqual(sounds,['deitar'])
})

test('ao cancelar uma rotina no meio do passo o pet termina de cruzar a célula',()=>{
  const pet=family[0], walk=createResident(plan,pet)
  const routine={id:'cancelar',room_code:'quarto',col:2,row:2,approach_col:1,approach_row:2,action:'rest'}
  advanceResident(plan,pet,walk,{now:0,dt:.1,routine})
  const destination=walk.route[0]
  assert.ok(walk.travelled>0 && walk.travelled<1)
  for(let tick=1;tick<=30;tick++)advanceResident(plan,pet,walk,{now:tick/30,dt:1/30})
  assert.deepEqual(walk.cell,destination)
  assert.equal(walk.x,destination[0]+.5)
  assert.equal(walk.z,destination[1]+.5)
  assert.equal(walk.restBlend,0)
})

test('duas rotinas trocam células de aproximação sem cruzar os moradores',()=>{
  const open=buildHousePlan([room('sala',0,0,5,5)])
  const traffic=createResidentTraffic(),pets=family.slice(0,2)
  const walks=traffic.update(open,pets,{now:0,dt:0})
  const routines=pets.map((pet,index)=>{
    const [col,row]=walks.get(pets[1-index].id).cell
    return {id:'troca-'+pet.id,status:'active',pet_id:pet.id,action:'company',room_code:'sala',col,row}
  })
  for(let tick=1;tick<=300;tick++){
    traffic.update(open,pets,{now:tick/30,dt:1/30,routines})
    const [a,b]=walks.values()
    assert.ok(Math.hypot(a.x-b.x,a.z-b.z)>.6)
  }
  for(const run of routines){
    assert.deepEqual(walks.get(run.pet_id).cell,[run.col,run.row])
    assert.equal(walks.get(run.pet_id).action,'carinho')
  }
})

test('receber o chamado e o fim da rotina juntos mantém o trajeto até o novo cômodo',()=>{
  const pet=family[0], walk=createResident(plan,pet)
  const routine={id:'sala',action:'company',room_code:'sala',col:4,row:2}
  advanceResident(plan,pet,walk,{now:0,dt:.1,routine})
  const called={...pet,room_code:'quarto'}
  advanceResident(plan,called,walk,{now:.1,dt:1/30})
  assert.ok(walk.route.length)
  for(let tick=1;walk.route.length && tick<600;tick++){
    advanceResident(plan,called,walk,{now:.1+tick/30,dt:1/30})
  }
  assert.equal(plan.cells.get(cellKey(...walk.cell)),'quarto')
})
