import assert from 'node:assert/strict'
import test from 'node:test'
import {Box3, Group, Vector3} from 'three'
import {createPetModel} from './src/world/petModel3d.js'
import {CODIGOS_ESPECIE, NOMES_CLIPES} from './src/render/petRig.js'

const meshes=root=>root.children[0].children.filter(child=>child.isSkinnedMesh)
const pose=root=>{
  const result=[]
  root.traverse(o=>{if(o.isBone) result.push(...o.position,...o.quaternion,...o.scale)})
  return result
}

test('seis anatomias em Y=0, frente +Z, duas superfícies e pés de apoio',()=>{
  for (const species of CODIGOS_ESPECIE) {
    const pet={id:3,species,growth:1}
    const model=createPetModel(pet)
    try {
      assert.ok(model.root instanceof Group)
      assert.equal(meshes(model.root).length,2)
      const feet=[]
      model.root.traverse(o=>{if(o.name.startsWith('pe.')) feet.push(o)})
      assert.equal(feet.length,species==='passaro'?2:4)
      const head=model.root.getObjectByName('cabeca')
      assert.ok(head.getWorldPosition(new Vector3()).z>0)
      const bounds=new Box3().setFromObject(model.root,true)
      assert.ok(Math.abs(bounds.min.y)<.008,species+' chão '+bounds.min.y)
      assert.ok(bounds.max.z-bounds.min.z>.63 && bounds.max.z-bounds.min.z<1.2,species+' comprimento')
      let triangles=0
      for(const mesh of meshes(model.root)) triangles+=mesh.geometry.index.count/3
      assert.ok(triangles<23000)
      for (const action of ['andar','correr','cheirar','brincar','dormir','comer','escovar','carinho','banho','voar']) {
        model.update(pet,action,1,1/60,true)
        const first=pose(model.root)
        assert.ok(first.every(Number.isFinite))
        model.update(pet,action,123,1/30,true)
        assert.deepEqual(pose(model.root),first)
      }
    } finally {model.dispose()}
  }
})

test('scene conserva o esqueleto e as poses com menos geometria nas seis espécies',()=>{
  for(const species of CODIGOS_ESPECIE) {
    const pet={species,id:17}
    const full=createPetModel(pet), scene=createPetModel(pet,{detail:'scene'})
    try {
      const batches=meshes(scene.root)
      assert.equal(batches.length,2)
      const names=m=>meshes(m.root)[0].skeleton.bones.map(b=>b.name)
      assert.deepEqual(names(scene),names(full))
      const triangles=m=>meshes(m.root).reduce((sum,o)=>sum+o.geometry.index.count/3,0)
      const ratio=triangles(scene)/triangles(full)
      assert.ok(ratio>=.50 && ratio<=.65,species+' ratio '+ratio)
      for(const growth of [0,1]) {
        for(const [i,action] of NOMES_CLIPES.entries()) {
          for(const model of [full,scene]) model.update({...pet,growth},action,2+i*.39,.24)
          assert.deepEqual(pose(scene.root),pose(full.root),species+' '+action)
        }
      }
    } finally {scene.dispose();full.dispose()}
  }
})

test('atenção local move o olhar sem deslocar o animal e cede ao sono',()=>{
  const pet={species:'gato',growth:1},m=createPetModel(pet,{detail:'scene'})
  const target={x:1.2,y:.83,z:1.1}
  try {
    m.root.position.set(-3,1,5)
    m.root.rotation.y=.9
    const head=m.root.getObjectByName('cabeca')
    const foot=m.root.getObjectByName('pe.dianteira.1')
    const settle=action=>m.update(pet,action,3,.25,true)
    settle('parado')
    const base=head.rotation.y,sole=foot.quaternion.clone()
    m.setAttention(target)
    target.x=-1.2
    settle('parado')
    assert.ok(head.rotation.y>base+.1)
    assert.ok(foot.quaternion.equals(sole))
    assert.deepEqual(m.root.position.toArray(),[-3,1,5])
    assert.equal(m.root.rotation.y,.9)
    m.setAttention(target,.5)
    settle('parado')
    assert.ok(head.rotation.y<base-.05)
    settle('dormir')
    const sleep=pose(m.root)
    m.setAttention(null)
    settle('dormir')
    assert.deepEqual(pose(m.root),sleep)
    settle('parado')
    assert.equal(head.rotation.y,base)
    m.setAttention({x:Infinity,y:0,z:1})
    settle('parado')
    assert.equal(head.rotation.y,base)
  } finally {m.dispose()}
})

test('crescimento mantém malhas e identidade do grupo do mundo',()=>{
  const pet={species:'coelho',stage:'filhote'}
  const model=createPetModel(pet)
  const group=model.root
  const head=group.getObjectByName('cabeca')
  const babyRatio=head.scale.x
  const babyHeight=new Box3().setFromObject(group,true).max.y
  const skin=meshes(group)[0]
  model.update({...pet,stage:'adulto'},'parado',0,0)
  assert.equal(meshes(group)[0],skin)
  assert.ok(head.scale.x<babyRatio)
  assert.ok(new Box3().setFromObject(group,true).max.y>babyHeight)
  group.position.set(1,2,3)
  group.rotation.y=.75
  model.update({...pet,species:'passaro',colors:['#ac7320'],accessories:{head:'pet_chapeu'}},'voar',1,.016)
  assert.equal(group,model.root)
  assert.deepEqual(group.position.toArray(),[1,2,3])
  assert.equal(group.rotation.y,.75)
  model.dispose()
})

test('trocas de vestuário liberam buffers e preservam texturas de outro morador',()=>{
  const pet={species:'cachorro',stage:'adulto'}
  const m=createPetModel(pet), other=createPetModel(pet)
  const first=meshes(m.root)[0]
  const tex=first.material.map
  let freed=0, released=0
  first.geometry.addEventListener('dispose',()=>freed++)
  tex.addEventListener('dispose',()=>released++)
  m.update({...pet,accessories:{neck:'pet_coleira',head:'pet_oculos_pet'}},'andar',.2,.016)
  assert.equal(freed,1)
  assert.notEqual(meshes(m.root)[0],first)
  assert.equal(meshes(other.root)[0].material.map,tex)
  m.dispose()
  m.dispose()
  assert.equal(released,0)
  other.dispose()
  assert.equal(released,1)
})

test('gestos de cuidado, marcha e repouso respeitam o piso em ambos os estágios',()=>{
  const vertex=new Vector3()
  for (const species of CODIGOS_ESPECIE) {
    const pet={species,growth:0}
    const model=createPetModel(pet)
    try {
      for (const growth of [0,1]) {
        pet.growth=growth
        for(const action of [...NOMES_CLIPES,'cheirar','carinho']) {
          let low=Infinity
          for(let f=0;f<13;f++) {
            model.update(pet,action,f*.113,.113)
            model.root.updateMatrixWorld(true)
            for(const mesh of meshes(model.root)) {
              for(let v=0;v<mesh.geometry.attributes.position.count;v+=11) {
                mesh.getVertexPosition(v,vertex).applyMatrix4(mesh.matrixWorld)
                low=Math.min(low,vertex.y)
              }
            }
          }
          assert.ok(low>-.014,species+' '+growth+' '+action+' y='+low)
        }
      }
    } finally {model.dispose()}
  }
})

test('detalhe próximo compartilha a pele animada, com máscara e descarte',()=>{
  const pet={species:'gato'}
  const m=createPetModel(pet,{detail:'close'})
  const skin=meshes(m.root)[0]
  const groom=skin.children.find(child=>child.isSkinnedMesh)
  assert.ok(groom)
  assert.equal(groom.skeleton,skin.skeleton)
  const mask=skin.geometry.attributes.furMask
  assert.equal(mask.itemSize,1)
  assert.ok(mask.array.includes(0) && mask.array.includes(1))
  let disposed=false
  groom.geometry.addEventListener('dispose',()=>{disposed=true})
  m.dispose()
  assert.ok(disposed)
})

test('um pé permanece no chão durante o apoio, apesar da respiração',()=>{
  for (const species of ['gato','cachorro','capivara','dragao']) {
    const pet={species,growth:1}
    const model=createPetModel(pet)
    const feet=[]
    model.root.traverse(o=>{if(o.name.startsWith('pe.')) feet.push(o)})
    const ankleY=feet[0].getWorldPosition(new Vector3()).y
    for(let i=0;i<90;i++) {
      model.update(pet,'andar',i/60,1/60)
      const low=Math.min(...feet.map(o=>o.getWorldPosition(new Vector3()).y))
      assert.ok(Math.abs(low-ankleY)<.009,species+' quadro '+i+' apoio '+low)
    }
    model.dispose()
  }
})
