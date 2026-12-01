import assert from 'node:assert/strict'
import test from 'node:test'
import {createLotCadence} from './src/world/lotCadence.js'

function trace(cadence,gaps,start=0) {
  let now=start
  const frames=[],changes=[]
  for(const gap of gaps){
    now+=gap
    const before=cadence.ratio
    if(cadence.shouldPaint(now))frames.push(now)
    if(cadence.ratio!==before)changes.push(cadence.ratio)
  }
  return {now,frames,changes}
}

test('cada oportunidade de 31–32 ms desenha, e monitores rápidos ficam em 30 FPS',()=>{
  const near=Array.from({length:256},(_,i)=>i%2 ? 32 : 31)
  const result=trace(createLotCadence(2),near)
  assert.equal(result.frames.length,near.length)
  assert.deepEqual(result.changes,[])
  for(const hz of [60,90,120,144]){
    const {frames,changes}=trace(createLotCadence(2),Array(8*hz).fill(1000/hz))
    assert.ok(Math.abs(frames.length-240)<=1, hz+' Hz: '+frames.length)
    assert.deepEqual(changes,[])
  }
})

test('20–22 FPS sustentados ajustam a resolução uma vez quando reduzir pixels não acelera o rAF',()=>{
  const cadence=createLotCadence(2)
  const gaps=Array.from({length:240},(_,i)=>[46,48,50][i%3])
  const {frames,changes}=trace(cadence,gaps)
  assert.equal(frames.length,gaps.length)
  assert.deepEqual(changes,[1.5])
})

test('picos breves e suspensão não somam pressão entre visitas',()=>{
  const cadence=createLotCadence(2)
  let now=0
  for(let i=0;i<5;i++){
    now=trace(cadence,[...Array(20).fill(48),2000,...Array(100).fill(31)],now).now
    assert.equal(cadence.ratio,1.75)
    now=trace(cadence,Array(18).fill(48),now).now
    cadence.reset()
    now+=60000
  }
})

test('pausar conserva o degrau, voltar à rota restaura a resolução inicial',()=>{
  const cadence=createLotCadence(2)
  trace(cadence,Array(40).fill(48))
  cadence.reset()
  assert.equal(cadence.ratio,1.5)
  assert.equal(createLotCadence(2).ratio,1.75)
})

test('a recuperação exige janelas saudáveis consecutivas e sobe um degrau por vez',()=>{
  const cadence=createLotCadence(2)
  const pressure=trace(cadence,[...Array(28).fill(60),...Array(90).fill(48)])
  assert.deepEqual(pressure.changes,[1.5,1.25])
  const brief=trace(cadence,Array(300).fill(31),pressure.now)
  assert.deepEqual(brief.changes,[])
  cadence.reset()
  const again=trace(cadence,Array(250).fill(31),brief.now+60000)
  assert.deepEqual(again.changes,[])
  const recovery=trace(cadence,Array(300).fill(31),again.now)
  assert.deepEqual(recovery.changes,[1.5])
  assert.deepEqual(trace(cadence,Array(500).fill(31),recovery.now).changes,[1.75])
})

test('se o degrau recuperado volta a pesar, o próximo ensaio aguarda o dobro',()=>{
  const cadence=createLotCadence(1)
  const initial=trace(cadence,Array(105).fill(48))
  assert.deepEqual(initial.changes,[.85])
  const recovery=trace(cadence,Array(900).fill(16),initial.now)
  assert.deepEqual(recovery.changes,[1])
  const relapse=trace(cadence,Array(75).fill(48),recovery.now)
  assert.deepEqual(relapse.changes,[.85])
  const premature=trace(cadence,Array(1100).fill(16),relapse.now)
  assert.deepEqual(premature.changes,[])
  assert.deepEqual(trace(cadence,Array(700).fill(16),premature.now).changes,[1])
})
