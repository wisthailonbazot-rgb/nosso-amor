import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildHousePlan} from './src/render/housePlan.js'
import {createResidentTraffic} from './src/world/lotTraffic.js'
import {createCityPetStop,createCityStopFoley} from './src/world/cityPetStop.js'
import {liberarFoley,pararFoley,pararFoleyDaCena,pedirFoley} from './src/world/petFoley.js'

const sala={code:'sala',x:0,y:0,w:7,h:5,unlocked:true,items:[]}
const room={...sala,code:'quarto',x:7,items:[{id:3,code:'house_caminha_pet',shape:'petbed',col:3,row:0,w:1,d:1}]}
const plan=buildHousePlan([sala,room],[{a:'sala',b:'quarto',axis:'v',x:7,y:2}])
const cat={id:1,species:'gato',active:true,room_code:'sala',stats:{energy:70}}
const run={id:8,status:'active',action:'rest',pet_id:1,room_code:'quarto',col:3,row:0,approach_col:3,approach_row:1}
function simulation(pets=[cat]) {
  const traffic=createResidentTraffic(), events=[]
  let target, clock=0
  function tick(options={}) {
    const walkers=traffic.update(plan,pets,{now:clock,dt:1/30,audibleRoom:'quarto',
      onAudibleTarget:key=>{target=key},onFoley:(species,action)=>events.push({target,species,action}),...options})
    clock+=1/30
    return walkers
  }
  return {tick,events}
}

test('casa emite na chegada física e só para o pet e o cômodo audíveis',()=>{
  const sim=simulation()
  sim.tick()
  let arrived=false
  for(let i=0;i<600;i++){
    const walk=sim.tick({routines:[{...run}]}).get(1)
    if(sim.events.length){assert.deepEqual(walk.cell,[10,1]);arrived=true}
  }
  assert.ok(arrived)
  assert.deepEqual(sim.events,[{target:'quarto/1/gato',species:'gato',action:'deitar'}])
  for(const opts of [{audibleRoom:'sala'},{editing:true},{inFrame:()=>false}]){
    const quiet=simulation()
    quiet.tick()
    for(let i=0;i<600;i++)quiet.tick({...opts,routines:[run]})
    assert.deepEqual(quiet.events,[])
  }
  const remount=simulation()
  for(let i=0;i<600;i++)remount.tick({routines:[run]})
  assert.deepEqual(remount.events,[])
  const others=simulation([{...cat,room_code:'quarto'},{...cat,id:2,species:'coelho',active:false}])
  others.tick()
  for(let i=0;i<600;i++)others.tick({routines:[{...run,pet_id:2}]})
  assert.ok(others.events.every(event=>event.species==='gato'))
})

test('companhia, forrageio, treino e contato natural usam uma emissão por chegada',()=>{
  const sim=simulation()
  const walk=sim.tick().get(1)
  for(const [id,action,sound] of [[1,'company','carinho'],[2,'forage','forragear'],[3,'train','treinar']]){
    const [col,row]=walk.cell
    const routine={...run,id,action,room_code:'sala',col,row,approach_col:col,approach_row:row}
    for(let i=0;i<20;i++)sim.tick({audibleRoom:'sala',routines:[routine]})
    assert.equal(sim.events.length,id)
    assert.equal(sim.events.at(-1).action,sound)
  }
  const rabbit={...cat,species:'coelho',room_code:'quarto',stats:{hunger:10}}
  const bowl={...room.items[0],code:'house_comedouro',shape:'bowl'}
  const feeder=buildHousePlan([{...room,x:0,items:[bowl]}])
  const traffic=createResidentTraffic(),sounds=[]
  for(let i=0;i<180;i++)traffic.update(feeder,[rabbit],{now:i/30,dt:1/30,audibleRoom:'quarto',onFoley:(...args)=>sounds.push(args)})
  assert.deepEqual(sounds,[['coelho','roer']])
})

test('cidade acompanha a pose e a visita, descarta retratos e passadas fora de quadro',()=>{
  const sounds=[], targets=[]
  const sample=createCityPetStop(),update=createCityStopFoley({setTarget:key=>targets.push(key),play:(...args)=>sounds.push(args)})
  const pet={id:1,species:'capivara'},now=Date.now()
  const trip={id:7,pet_id:1,progress:{at:'praca',at_since:new Date(now).toISOString()}}
  function frame(t,visible=true,animal=pet){
    const pose=sample(trip,now+t,animal.species)
    update(trip,animal,trip.progress.leg?'andar':pose.action,visible)
  }
  frame(0)
  assert.deepEqual(sounds,[])
  trip.progress.leg={}
  frame(10)
  delete trip.progress.leg
  trip.progress.at_since=new Date(now+30).toISOString()
  for(let i=0;i<150;i++)frame(30+i*40)
  assert.deepEqual(sounds,[['capivara','forragear'],['capivara','deitar']])
  trip.progress.at_since=new Date(now+8000).toISOString()
  frame(8000,false);frame(8150,true);frame(8300,true,{id:2,species:'gato'})
  assert.equal(targets.at(-1),null)
  assert.equal(sounds.length,2)
})

test('download tardio é descartado e a desmontagem anterior preserva o som do novo palco',async t=>{
  const pending=[],started=[]
  const ctx={state:'running',decodeAudioData:(bytes,done)=>done(bytes),
    createBufferSource:()=>({playbackRate:{},connect:next=>next,start(){started.push(this.buffer)},stop(){},disconnect(){}}),
    createGain:()=>({gain:{},connect:next=>next,disconnect(){}})}
  for(const [key,value] of Object.entries({document:{hidden:false},location:{href:'http://localhost/pet'}})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key]})
  }
  t.mock.method(globalThis,'fetch',url=>new Promise(resolve=>pending.push(()=>resolve({
    ok:true,arrayBuffer:async()=>url,
  }))))
  const a=Symbol(),b=Symbol()
  const play=(scope,action)=>pedirFoley(ctx,{species:'gato',action},1,()=>({}),scope)
  liberarFoley()
  t.after(pararFoley)
  assert.ok(play(a,'carinho'))
  pararFoleyDaCena(a)
  assert.ok(play(b,'escovar'))
  pararFoleyDaCena(a)
  pending[0]();pending[1]()
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(started.length,1)
  assert.match(started[0],/escova-/)
})
