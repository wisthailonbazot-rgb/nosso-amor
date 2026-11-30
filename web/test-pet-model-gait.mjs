import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,Vector3} from 'three'
import {createPetModel} from './src/world/petModel3d.js'

function soles(mesh) {
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes
  const points=new Map()
  for(let i=0;i<position.count;i++) {
    const bone=mesh.skeleton.bones[skinIndex.getX(i)]
    if(!bone.name.startsWith('pe.') || skinWeight.getX(i)<.999)continue
    const last=points.get(bone)
    if(last===undefined || position.getY(i)<position.getY(last))points.set(bone,i)
  }
  return [...points.values()]
}

function sampleRoute(species,growth,withTravel) {
  const pet={species,growth},model=createPetModel(pet)
  const actor=new Group(),dt=1/30,scale=2.05
  actor.scale.setScalar(scale)
  actor.add(model.root)
  const mesh=model.root.children[0].children.find(o=>o.isSkinnedMesh)
  const indices=soles(mesh)
  let old=[],previousAction,slip=0,supported=0,airborne=0,walkFrames=0,maxStep=0,floor=Infinity
  try {
    for(let i=0;i<135;i++) {
      const dyaw=i>=30&&i<54?.8*dt:0
      const rate=i<60?.67:i<86?.67*(86-i)/26:i<112?1.4:0
      const action=i<86?'andar':i<112?'correr':'escovar'
      actor.rotation.y+=dyaw
      const dx=.13*Math.sin(i/16)*rate*dt/scale,dz=rate*dt/scale
      const cos=Math.cos(actor.rotation.y),sin=Math.sin(actor.rotation.y)
      actor.position.x+=scale*(cos*dx+sin*dz)
      actor.position.z+=scale*(cos*dz-sin*dx)
      model.update(pet,action,i*dt,dt,false,withTravel?{dx,dz,dyaw}:undefined)
      actor.updateMatrixWorld(true)
      const now=indices.map(idx=>mesh.getVertexPosition(idx,new Vector3()).applyMatrix4(mesh.matrixWorld))
      for(const p of now)floor=Math.min(floor,p.y)
      if(old.length && i<112)maxStep=Math.max(maxStep,...now.map((p,j)=>p.distanceTo(old[j])))
      if(action==='andar' && previousAction===action) {
        walkFrames++
        if(now.every(p=>p.y>.013))airborne++
        for(const [j,p] of now.entries()) {
          if(p.y>.013||old[j].y>.013)continue
          slip+=Math.hypot(p.x-old[j].x,p.z-old[j].z)/dt
          supported++
        }
      }
      previousAction=action
      old=now
    }
    return {mean:slip/supported,supported,airborne,walkFrames,floor,maxStep}
  } finally {model.dispose()}
}

test('deslocamento local reduz o escorregamento da sola em marcha e giro',()=>{
  for(const species of ['gato','cachorro','capivara','dragao']) {
    for(const growth of [0,1]){
      const before=sampleRoute(species,growth,false),after=sampleRoute(species,growth,true)
      assert.ok(after.mean<before.mean*.43,species+' '+JSON.stringify({before,after}))
      assert.ok(after.supported>=after.walkFrames,species+' sem apoio suficiente')
      assert.ok(after.airborne<=1,species+' perdeu o chão na marcha')
      assert.ok(after.maxStep<.24,species+' descontinuidade ao trocar de marcha '+after.maxStep)
      assert.ok(after.floor>-.025,species+' sola abaixo do piso '+after.floor)
    }
  }
})

test('pausa conserva as solas e movimento reduzido delega à pose estável',()=>{
  const pet={species:'cachorro',growth:.4},m=createPetModel(pet)
  const mesh=m.root.children[0].children.find(o=>o.isSkinnedMesh),indices=soles(mesh)
  const coords=()=>{
    m.root.updateMatrixWorld(true)
    return indices.map(i=>mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld))
  }
  try {
    const dt=1/30
    for(let i=0;i<=40;i++)m.update(pet,'correr',i*dt,dt,false,{dx:.002,dz:.019,dyaw:.015})
    const before=coords()
    for(let i=0;i<20;i++)m.update(pet,'correr',40*dt,0)
    assert.ok(coords().every((p,i)=>p.distanceTo(before[i])<1e-7))
    m.update(pet,'correr',2,dt,true,{dx:.1,dz:.2,dyaw:.3})
    const still=coords()
    m.update(pet,'correr',12,dt,true)
    assert.ok(coords().every((p,i)=>p.distanceTo(still[i])<1e-7))
    m.update(pet,'carinho',13,dt,false,{dx:NaN,dz:0,dyaw:0})
    assert.ok(coords().every(p=>p.toArray().every(Number.isFinite)))
  } finally {m.dispose()}
})

test('o último passo lateral chega ao gesto da bola sem salto da sola',()=>{
  for(const species of ['gato','cachorro']) {
    const pet={species,growth:1},m=createPetModel(pet),actor=new Group()
    const mesh=m.root.children[0].children.find(o=>o.isSkinnedMesh),indices=soles(mesh)
    const feet=()=>{
      actor.updateMatrixWorld(true)
      return indices.map(i=>mesh.getVertexPosition(i,new Vector3()).applyMatrix4(mesh.matrixWorld))
    }
    actor.add(m.root)
    actor.scale.setScalar(2.05)
    try {
      for(let i=0;i<35;i++) {
        actor.position.x-=.016*2.05;actor.position.z-=.021*2.05
        m.update(pet,'andar',i/30,1/30,false,{dx:-.016,dz:-.021,dyaw:0})
      }
      const last=feet()
      actor.position.x-=.008*2.05;actor.position.z-=.010*2.05
      m.update(pet,'cheirar',35/30,1/30,false,{dx:-.008,dz:-.010,dyaw:0})
      const first=feet()
      assert.ok(first.every((p,i)=>p.distanceTo(last[i])<.045),species+' soltou o apoio ao tocar a bola')
    } finally {m.dispose()}
  }
})

test('coelho e pássaro conservam os saltitos com a entrada de percurso',()=>{
  for(const species of ['coelho','passaro'])
    assert.deepEqual(sampleRoute(species,0,true),sampleRoute(species,0,false))
})
