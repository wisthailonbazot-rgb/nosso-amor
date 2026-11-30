import * as THREE from 'three'
import { buildHousePlan } from '../src/render/housePlan.js'
import { createLotArchitecture } from '../src/world/lotArchitecture.js'
import { createLotCamera } from '../src/world/lotCamera.js'
import { createLotLighting } from '../src/world/lotLighting.js'

const rooms = [
  { code:'sala', x:8,y:18,w:10,h:8 }, { code:'cozinha', x:8,y:10,w:10,h:8 },
  { code:'quarto', x:18,y:18,w:10,h:8 }, { code:'varanda', x:18,y:10,w:10,h:8 },
  { code:'quintal', x:8,y:0,w:14,h:10,outdoor:true },
].map(r=>({...r,unlocked:true}))
const doors = [
  ['sala','cozinha',12,18,'h'],['sala','quarto',18,21,'v'],['cozinha','varanda',18,13,'v'],
  ['quarto','varanda',22,18,'h'],['varanda','quintal',21,10,'h'],['sala','quintal',8,22,'v'],
  ['cozinha','quintal',12,10,'h'],['quarto','quintal',28,22,'v'],
].map(([a,b,x,y,axis])=>({a,b,x,y,axis}))
const plan=buildHousePlan(rooms,doors)
const scene=new THREE.Scene(), view=createLotCamera(), light=createLotLighting(scene)
const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true})
renderer.outputColorSpace=THREE.SRGBColorSpace
renderer.toneMapping=THREE.ACESFilmicToneMapping
renderer.shadowMap.enabled=true
renderer.shadowMap.type=THREE.PCFShadowMap
// Three owns a renderer-wide BRDF lookup texture after the first PBR draw.
const warmScene=new THREE.Scene()
const probe=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial())
warmScene.add(probe)
renderer.render(warmScene,view.camera)
probe.geometry.dispose()
probe.material.dispose()
const baseline={...renderer.info.memory}
let architecture, furniture, quarter=0
let done
const loaded=new Promise(resolve=>{done=resolve})
THREE.DefaultLoadingManager.onLoad=done
function create(fullWalls=false, source=plan) {
  architecture?.dispose()
  architecture=createLotArchitecture(source,{fullWalls,viewQuarter:quarter})
  scene.add(architecture.root)
}
create()
await loaded
const regions={
  lote:null, casa:{x:7.2,y:9.2,w:21.6,h:17.6}, sala:rooms[0], varanda:rooms[3],
  divisorias:{x:9.6,y:18.6,w:5.1,h:4.5}, janela:{x:8,y:19,w:4.7,h:4.7}, lago:{x:.25,y:4.7,w:5.3,h:4.7,outdoor:true},
}
function draw(region='lote',period='tarde',q=0) {
  renderer.setSize(innerWidth,innerHeight,false)
  view.resize(innerWidth,innerHeight)
  view.rotate(q-quarter)
  quarter=q
  architecture.setViewQuarter(q)
  light.setPeriod(period)
  view.frame(regions[region],plan)
  architecture.update(4,true)
  renderer.render(scene,view.camera)
  return {calls:renderer.info.render.calls,triangles:renderer.info.render.triangles}
}
function check(yes,label) {if(!yes)throw new Error(label)}
function renderChecks() {
  const modes=[]
  for(let q=0;q<4;q++){
    const {calls,triangles}=draw('lote','tarde',q)
    modes.push({quarter:q,calls,triangles})
    check(calls<=40 && triangles>1000,'Orçamento do passe de cor, quadrante '+q)
  }
  const fixed=architecture.root.getObjectByName('Lote/reboco')
  const fixedGeometry=fixed.geometry
  const allPaint=[{col:0,row:0,material:'ladrilho'},{col:1,row:0,material:'ladrilho'},{col:2,row:0,material:'seixo'},
    {col:3,row:0,material:'saibro'},{col:10,row:-1,material:'seixo'}]
  const paint=tiles=>architecture.setTiles([{...rooms[0],tiles}])
  paint(allPaint)
  const tile=name=>architecture.root.getObjectByName('Piso pintado/'+name)
  const geo=tile('ladrilho').geometry
  check(geo.drawRange.count===12 && tile('seixo').geometry.drawRange.count===6 && tile('saibro').geometry.drawRange.count===6,'Três acabamentos do backend')
  check(geo.attributes.position.getX(0)===8 && geo.attributes.position.getZ(0)===18 && geo.attributes.position.getY(0)===0,'Piso local para global')
  const stable=tile('seixo').geometry.attributes.position.version
  paint(allPaint.slice(1))
  check(fixed.geometry===fixedGeometry && tile('ladrilho').geometry===geo && geo.drawRange.count===6,'Edição preserva buffers existentes')
  check(geo.attributes.position.getX(0)===9 && tile('seixo').geometry.attributes.position.version===stable,'Remoção compactada, demais materiais preservados')
  paint([])
  check(!tile('ladrilho').visible && !tile('seixo').visible && !tile('saibro').visible,'Limpar pintura')
  draw('lote','manha',0)
  function trace(x,z,v,height) {
    const start=new THREE.Vector3(x-(v?.27:0),height,z-(v?0:.27))
    return new THREE.Raycaster(start,new THREE.Vector3(v?1:0,0,v?0:1),0,.54)
      .intersectObjects(architecture.root.children.filter(o=>o.isMesh),false).length
  }
  for(let q=0;q<4;q++){
    architecture.setViewQuarter(q)
    check(Boolean(trace(8,18.34,true,1.2))===[0,1].includes(q),'Recorte oeste, quadrante '+q)
    check(Boolean(trace(8.34,26,false,1.2))===[1,2].includes(q),'Recorte sul, quadrante '+q)
    check(!trace(18,19.12,true,1.2),'Divisória em corte')
  }
  const modules=[
    {axis:'h',col:3,row:3,kind:'wall'}, {axis:'h',col:4,row:3,kind:'window'},
    {axis:'v',col:4,row:2,kind:'door'}, {axis:'h',col:5,row:3,kind:'door'},
  ]
  const parts=specs=>architecture.setPartitions([{...rooms[0],partitions:specs}])
  const localRay=(x,y,z,dx,dz)=>new THREE.Raycaster(new THREE.Vector3(x,y,z),new THREE.Vector3(dx,0,dz),0,.5)
    .intersectObjects(architecture.root.getObjectByName('Divisórias construídas').children.filter(m=>m.visible))
  parts(modules)
  const plaster=architecture.root.getObjectByName('Construção/Lote/reboco')
  const version=plaster.instanceMatrix.version
  parts(modules)
  check(plaster.instanceMatrix.version===version,'Prévia idêntica reenviou matrizes')
  check(!localRay(13.5,.14,20.75,0,1).length,'Porta modular bloqueada')
  check(localRay(11.5,.10,20.75,0,1).length,'Parede modular sem volume')
  check(!localRay(11.5,.61,20.75,0,1).length,'Parede modular encobre o cômodo em corte')
  const before=plaster.instanceMatrix.version
  parts([...modules.slice(0,1),{...modules[1],kind:'door'},...modules.slice(2)])
  check(plaster.instanceMatrix.version>before && fixed.geometry===fixedGeometry,'Troca de módulo reconstruiu a casa')
  parts([])
  check(architecture.root.getObjectByName('Divisórias construídas').children.every(m=>!m.visible),'Remoção das divisórias')
  create(true)
  parts(modules)
  check(localRay(12.31,1.26,20.75,0,1).some(h=>h.object.material.transparent),'Vidro modular ausente')
  check(localRay(12.31,.40,20.75,0,1).some(h=>!h.object.material.transparent),'Peitoril modular ausente')
  check(!localRay(13.5,1.0,20.75,0,1).length,'Passagem modular em altura completa')
  parts(modules.map(m=>({...m,height:'half'})))
  check(localRay(11.5,.93,20.75,0,1).length && !localRay(11.5,1.17,20.75,0,1).length,'Mureta de meia altura')
  check(localRay(12.31,.72,20.75,0,1).some(h=>h.object.material.transparent),'Vidro de meia altura')
  check(!localRay(13.5,.75,20.75,0,1).length,'Portão de meia altura bloqueado')
  scene.updateMatrixWorld(true)
  for(const door of plan.doors){
    const v=door.axis==='v'
    check(!trace(door.x+(v?0:.5),door.y+(v?.5:0),v,.9),'Passagem obstruída '+door.key)
    check(trace(door.x+(v?0:.047),door.y+(v?.047:0),v,1.3),'Batente ausente '+door.key)
  }
  check(trace(18,19.12,true,1.2),'Divisória completa')
  create(false)
  draw()
  return modes
}
function measure(){
  // Shadow and colour draws are counted together only with autoReset disabled.
  renderer.info.autoReset=false
  renderer.info.reset()
  draw()
  const total={calls:renderer.info.render.calls,triangles:renderer.info.render.triangles}
  renderer.shadowMap.enabled=false
  renderer.info.reset()
  const color=draw()
  renderer.shadowMap.enabled=true
  renderer.info.autoReset=true
  return {total,color,shadowCalls:total.calls-color.calls}
}
window.lotQA={
  draw,renderChecks,measure,
  stress(){
    const finishes=['madeira','ceramica','carpete','grama','pedra','ladrilho','saibro','seixo','terracota']
    let edgeCount=0,tileCount=0
    const edited=rooms.map(room=>{
      const tiles=[],partitions=[]
      for(let row=0;row<room.h;row++)for(let col=0;col<room.w;col++){
        tiles.push({col,row,material:finishes[(row+col)%finishes.length]})
        if(!room.outdoor && col>0 && (col+row)%2===0){
          partitions.push({axis:'v',col,row,kind:['door','window','wall'][(row+col)%3]})
        }
      }
      edgeCount+=partitions.length;tileCount+=tiles.length
      return {...room,tiles,partitions}
    })
    architecture.setTiles(edited);architecture.setPartitions(edited)
    const stats=measure()
    architecture.setTiles(rooms);architecture.setPartitions(rooms)
    return {edgeCount,tileCount,...stats}
  },
  async furnished(){
    const {furnish}=await import('./lot-architecture-furnished.js')
    furniture=await furnish(scene)
    let samples=0
    for(let q=0;q<4;q++){draw('casa','manha',q);samples+=furniture.verifySightlines(view.camera,architecture.root)}
    return samples
  },
  samplePartitions(){
    create(true)
    const partitions=[
      {axis:'h',col:2,row:3,kind:'wall'},{axis:'h',col:3,row:3,kind:'window'},
      {axis:'h',col:4,row:3,kind:'door'},{axis:'h',col:5,row:3,kind:'wall'},
      {axis:'v',col:2,row:2,kind:'window'},
    ]
    architecture.setPartitions([{...rooms[0],partitions}])
    furniture.group.visible=false
    draw('divisorias','manha',0)
  },
  async ready(){await Promise.all(Array.from(new Set(architecture.root.children.filter(m=>m.material?.map).map(m=>m.material.map.image))).filter(Boolean).map(i=>i.decode?.()))},
  dispose(){
    furniture?.dispose()
    architecture.dispose()
    architecture.dispose()
    light.dispose()
    renderer.render(scene,view.camera)
    const memory={...renderer.info.memory}
    renderer.dispose()
    return {geometries:memory.geometries-baseline.geometries,textures:memory.textures-baseline.textures}
  },
}
draw()
