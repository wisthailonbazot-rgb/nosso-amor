import test from 'node:test'
import assert from 'node:assert/strict'
import {applyResidentEvent,createLotRoutines,reuseLotData} from './src/world/lotSnapshot.js'

const first={id:'a',pet_id:2,status:'active',started_at:'2026-12-01T12:00:00.123450+00:00'}
const second={...first,id:'b',started_at:'2026-12-01T12:00:00.123499+00:00'}
const neighbor={...first,id:'c',pet_id:1}

test('um evento de cuidado durante a leitura atualiza o morador certo e preserva o pet selecionado',()=>{
  const rooms=[{code:'sala'}]
  const first={id:1,room_code:'sala',active:true},second={id:2,room_code:'sala',active:false}
  const home={rooms,pet:{...first},pets:[first,second]}
  const event={id:2,room_code:'quarto',stats:{energy:74}}
  const updated=applyResidentEvent(home,event)
  assert.equal(updated.pet,home.pet)
  assert.equal(updated.rooms,rooms)
  assert.deepEqual(updated.pets,[first,{...second,...event}])
  const selected=applyResidentEvent(updated,{...event,id:1})
  assert.deepEqual(selected.pet,selected.pets[0])
  assert.equal(applyResidentEvent(home,{id:3}),home)
})

test('o GET em curso preserva início e fim recebidos por evento e inclui os demais pets',()=>{
  const state=createLotRoutines(), pending=state.version
  assert.deepEqual(state.event(first),[first])
  assert.deepEqual(state.snapshot([neighbor],pending),[first,neighbor])
  const next=state.version
  assert.deepEqual(state.event({...first,status:'completed'}),[neighbor])
  assert.deepEqual(state.snapshot([first,neighbor],next),[neighbor])
  assert.equal(state.event(first),null)
})

test('uma releitura recupera fim perdido e eventos antigos não substituem a rotina seguinte',()=>{
  const state=createLotRoutines()
  state.snapshot([first],state.version)
  assert.equal(state.event(first),null)
  assert.deepEqual(state.snapshot([],state.version),[])
  assert.equal(state.event(first),null)
  assert.deepEqual(state.snapshot([second],state.version),[second])
  assert.equal(state.event(first),null)
  assert.equal(state.event({...first,status:'interrupted'}),null)
  assert.deepEqual(state.snapshot([second],state.version),[second])
})

test('o snapshot pode trazer uma rotina mais recente que o último evento recebido durante a leitura',()=>{
  const state=createLotRoutines(),pending=state.version
  state.event({...first,status:'completed'})
  assert.deepEqual(state.snapshot([second],pending),[second])
  assert.equal(state.event(first),null)
})

test('atualizar dados de pets conserva a identidade da geometria até haver mudança no mapa',()=>{
  const rooms=[{code:'sala',revision:1,mess:[],items:[],ambience:{light:{enabled:true}}}]
  const doors=[{a:'sala',b:'quarto',x:2,y:3}]
  for(const value of [rooms,doors])assert.equal(reuseLotData(value,structuredClone(value)),value)
  for(const change of [{mess:[{id:1}]},{items:[{code:'mesa'}]},{ambience:{light:{enabled:false}}}]){
    const updated=[{...rooms[0],...change}]
    assert.equal(reuseLotData(rooms,updated),updated)
  }
})
