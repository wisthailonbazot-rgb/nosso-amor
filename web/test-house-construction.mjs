import assert from 'node:assert/strict'
import test from 'node:test'
import {extendStroke, startStroke, strokeChanged} from './src/components/construction/paving.js'
import {internalEdge, partitionIssue, tracePartitions} from './src/components/construction/partitions.js'

const tile = (col,row) => ({roomCode:'sala',col,row})
const room = {code:'sala',w:5,h:4,tiles:[],partitions:[],items:[]}
const wall = {axis:'v',kind:'wall',height:'full'}

test('o pincel cobre um salto rápido e a borracha respeita o piso de fundo', () => {
  const start = tile(0,2)
  const stroke = startStroke(room,start,'saibro','brush')
  const tiles = extendStroke(stroke,tile(4,2))
  assert.deepEqual(tiles.map(t => t.col),[0,1,2,3,4])
  assert.ok(strokeChanged(stroke))
  const erase = startStroke({...room,tiles},tile(2,2),null,'brush')
  assert.deepEqual(extendStroke(erase,tile(4,2)).map(t => t.col),[0,1])
  assert.equal(room.tiles.length,0)
})

test('encolher o retângulo e recuar o traço recuperam a composição original', () => {
  const start = tile(3,2)
  const tiles = [{col:0,row:0,material:'grama'}]
  const stroke = startStroke({...room,tiles},start,'seixo','area')
  assert.equal(extendStroke(stroke,tile(0,0)).length,12)
  const reduced = extendStroke(stroke,tile(2,2))
  assert.deepEqual(reduced,[...tiles,{col:2,row:2,material:'seixo'},{col:3,row:2,material:'seixo'}])
  assert.equal(tiles.length,1)
})

test('aresta interna, altura padrão e substituição idempotente após reabrir', () => {
  assert.equal(internalEdge(room,tile(0,1),'v'),false)
  assert.equal(internalEdge(room,tile(0,1),'h'),true)
  const original = [{row:0,col:2,kind:'wall',axis:'v'}]
  assert.equal(tracePartitions(original,wall,tile(2,0),tile(2,0)),original)
  const next = tracePartitions(original,{...wall,kind:'window',height:'half'},tile(2,0),tile(4,3))
  assert.deepEqual(next.map(e => [e.col,e.row,e.kind,e.height]),[
    [2,0,'window','half'],[2,1,'window','half'],[2,2,'window','half'],[2,3,'window','half'],
  ])
  assert.equal(original[0].kind,'wall')
})

test('uma saída desbloqueada de cada lado permite duas áreas independentes', () => {
  const partitions = tracePartitions([],wall,tile(2,0),tile(2,3))
  const divided = {...room,partitions}
  assert.match(partitionIssue(divided,new Set(['0:0'])),/coluna 3, linha 1 ficaria sem acesso/)
  assert.equal(partitionIssue(divided,new Set(['0:0','4:0'])),'')
  const withDoor = tracePartitions(partitions,{...wall,kind:'door'},tile(2,1),tile(2,1))
  assert.equal(partitionIssue({...divided,partitions:withDoor},new Set(['0:0'])),'')
})
