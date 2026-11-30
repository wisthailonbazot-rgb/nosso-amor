import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { Box3, Group, Raycaster, Vector3 } from 'three'
import { createFurnitureLibrary } from './src/world/furniture3d.js'
import { FURNITURE_SIZES } from './src/render/furnitureSizes.js'

if (!globalThis.ProgressEvent) globalThis.ProgressEvent = class ProgressEvent extends Event { constructor(type, init) { super(type); Object.assign(this, init) } }

// GLTFLoader needs the browser bitmap API when material PNGs are embedded.
// Validate the actual PNG bytes here. The screenshot fixture decodes them in Chrome.
globalThis.self ??= globalThis
globalThis.createImageBitmap ??= async blob => {
  const bytes=Buffer.from(await blob.arrayBuffer())
  assert.equal(bytes.subarray(1,4).toString(),'PNG')
  return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),close() {}}
}

const near = (a,b,msg) => assert.ok(Math.abs(a-b)<2e-5,msg+' ('+a+', '+b+')')
const vectorNear = (a,b,msg) => ['x','y','z'].forEach(axis=>near(a[axis],b[axis],msg+' '+axis))
const bounds = object => new Box3().setFromObject(object,true)
function vertices(root, accept = () => true) {
  root.updateMatrixWorld(true)
  const points=[]
  root.traverse(mesh=>{
    if(!mesh.isMesh) return
    const {position,color}=mesh.geometry.attributes
    for(const index of new Set(mesh.geometry.index.array)){
      const p=new Vector3().fromBufferAttribute(position,index).applyMatrix4(mesh.matrixWorld)
      if(accept(p,color,index,mesh)) points.push(p)
    }
  })
  return points
}
const average=points=>{
  assert.ok(points.length)
  return points.reduce((sum,p)=>sum.add(p),new Vector3()).divideScalar(points.length)
}
// Shoot from both directions to collect the lower and upper surfaces at the
// center of each foot. A model can have minY=0 but a rail suspended above it.
function checkSupports(root,shape) {
  const lower=vertices(root,p=>p.y<.024)
  const floors=shape==='bed'?.18:.195
  for(const sx of [-1,1]) for(const sz of [-1,1]){
    const foot=average(lower.filter(p=>p.x*sx>0 && p.z*sz>0))
    const contacts=[]
    for(const [height,dy] of [[-1,1],[4,-1]]){
      const ray=new Raycaster(new Vector3(foot.x+.00039,height,foot.z+.00021),new Vector3(0,dy,0))
      for(const hit of ray.intersectObject(root,true)){
        if(hit.point.y<-.001 || hit.point.y>floors+.01)continue
        const y=hit.point.y
        if(!contacts.some(p=>p.mesh===hit.object && p.dy===dy && Math.abs(p.y-y)<1e-5))contacts.push({y,dy,mesh:hit.object})
      }
    }
    contacts.sort((a,b)=>a.y-b.y)
    let occupied=0,last=0
    for(const {y,dy} of contacts){
      if(!occupied)assert.ok(y-last<.022,shape+' pé '+sx+'/'+sz+' com vão entre '+last+' e '+y)
      occupied+=dy;last=y
    }
    assert.ok(occupied>0 || floors-last<.022,shape+' sem apoio sob a estrutura no pé '+sx+'/'+sz)
  }
}
test('61 modelos GLB, posição, paredes, quatro direções, cache e descarte',async t=>{
  const hits=new Map()
  const server=createServer(async(req,res)=>{
    const file=req.url.slice(1)
    hits.set(file,(hits.get(file) || 0)+1)
    try{
      const bytes=await readFile(new URL('./public/modelos/moveis/'+file,import.meta.url))
      res.writeHead(200,{'Content-Type':'model/gltf-binary'}).end(bytes)
    }catch{ res.writeHead(404).end() }
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const assetBase='http://127.0.0.1:'+server.address().port+'/'
  const lib=createFurnitureLibrary({assetBase})
  t.after(()=>lib.dispose())
  const resources=new Set()
  const minted=new Map()
  assert.equal(Object.keys(FURNITURE_SIZES).length,61)
  for(const [shape,[width,depth]] of Object.entries(FURNITURE_SIZES)){
    const webp=await readFile(new URL('./public/modelos/previas/'+shape+'.webp',import.meta.url))
    assert.equal(webp.toString('ascii',0,4),'RIFF')
    assert.equal(webp.toString('ascii',8,16),'WEBPVP8X')
    assert.equal(webp[20]&16,16,shape+' canal alfa')
    assert.equal(webp.readUIntLE(24,3)+1,224)
    assert.equal(webp.readUIntLE(27,3)+1,224)
    const raw=await readFile(new URL('./public/modelos/moveis/'+shape+'.glb',import.meta.url))
    assert.equal(raw.toString('utf8',0,4),'glTF')
    const json=JSON.parse(raw.toString('utf8',20,20+raw.readUInt32LE(12)))
    assert.ok(json.buffers.every(b=>!b.uri) && !json.images?.some(i=>i.uri))
    assert.equal(json.asset.extras.shape,shape)
    const all=await Promise.all([0,1,2,3].map(dir=>lib.create({shape,dir,w:dir%2?depth:width,d:dir%2?width:depth})))
    if(['sofa','armchair','bed'].includes(shape))checkSupports(all[0],shape)
    const baseline=bounds(all[0]).getSize(new Vector3())
    for(const [dir,root] of all.entries()){
      const box=bounds(root),size=box.getSize(new Vector3()),center=box.getCenter(new Vector3())
      const w=dir%2?depth:width,d=dir%2?width:depth
      near(box.min.y,0,shape+' no piso');near(center.x,0,shape+' centro X');near(center.z,0,shape+' centro Z')
      assert.ok(size.x<=w+2e-5 && size.z<=d+2e-5,shape+' ultrapassa '+w+' × '+d+' em '+dir)
      vectorNear(size,new Vector3(dir%2?baseline.z:baseline.x,baseline.y,dir%2?baseline.x:baseline.z),shape+' giro')
      assert.ok(size.y>.01 && size.x>.1 && size.z>.01)
      const front=[new Vector3(0,0,1),new Vector3(-1,0,0),new Vector3(0,0,-1),new Vector3(1,0,0)][dir]
      if(shape==='sofa' || shape==='bed'){
        const crest=average(vertices(root,p=>p.y>size.y-.028))
        assert.ok(crest.dot(front)<-.2,shape+' encosto/cabeceira no lado de trás no giro '+dir)
      }
      if(['frame','frame_couple','mirror','clock'].includes(shape)){
        const shift=root.userData.wallMount
        near(shift.dot(front)-((dir%2?size.x:size.z)/2),-depth/2+.008,shape+' costas junto à parede')
        assert.ok(shift.y>.5)
        // Cast through the front and back of the mounted object. In every
        // heading the artwork, dial or reflective panel faces into the room.
        const target=box.getCenter(new Vector3())
        const see=(direction)=>new Raycaster(target.clone().addScaledVector(direction,2),direction.clone().negate()).intersectObject(root,true)[0]
        const face=see(front),back=see(front.clone().negate())
        assert.ok(face && back,shape+' ambas as faces visíveis')
        const normal=face.face.normal.clone().transformDirection(face.object.matrixWorld)
        assert.ok(normal.dot(front)>.65,shape+' normal frontal no giro '+dir)
        assert.notEqual(face.object.material.name,'wood',shape+' mostra madeira em vez da face no giro '+dir)
        assert.equal(back.object.material.name,'wood',shape+' moldura traseira no giro '+dir)
        if(shape!=='mirror'){
          const detail=average(vertices(root,(p,color,i,mesh)=>shape==='clock'?mesh.material.name==='metal':mesh.material.name!=='wood'))
          assert.ok(detail.dot(front)>0,shape+' arte voltada para dentro')
        }
      }
      root.traverse(node=>{
        if(!node.isMesh)return
        const mat=node.material
        assert.ok(mat.isMeshStandardMaterial && node.receiveShadow && node.geometry.attributes.color)
        assert.equal(node.castShadow,!mat.transparent)
        if(minted.has(mat.name)) assert.equal(minted.get(mat.name),mat)
        minted.set(mat.name,mat)
        resources.add(node.geometry); resources.add(mat)
        if(mat.map) resources.add(mat.map)
        if(mat.name==='wood' || mat.name==='quilt' || mat.name.startsWith('upholstery')){
          assert.ok(mat.normalMap && mat.normalMap!==mat.map && mat.normalMap.colorSpace==='',shape+' relevo linear')
          assert.deepEqual(mat.normalMap.repeat.toArray(),mat.map.repeat.toArray())
          resources.add(mat.normalMap)
        }else assert.ok(!mat.normalMap,shape+' relevo aplicado fora do acabamento')
        if(['console','microwave','toybox','washer'].includes(shape))assert.notEqual(mat.name,'upholstery')
      })
      if(dir) assert.equal(root.children[0].children[0].geometry,all[0].children[0].children[0].geometry)
    }
    const world=new Group()
    all.forEach(item=>world.add(item))
    for(const item of all)lib.release(item)
    assert.equal(world.children.length,0)
    assert.equal(hits.get(shape+'.glb'),1,shape+' só uma transferência para os quatro giros')
  }
  const taller=await lib.create({shape:'sofa',w:1.5,d:6,dir:1})
  const original=await lib.create({shape:'sofa'})
  const scaled=bounds(taller).getSize(new Vector3()),base=bounds(original).getSize(new Vector3())
  vectorNear(scaled,new Vector3(base.z*1.5,base.y,base.x*2),'tamanho salvo já girado')
  lib.release(taller);lib.release(original)
  await assert.rejects(lib.create({shape:'desconhecido'}),RangeError)
  const counts=new Map()
  for(const resource of resources) resource.addEventListener('dispose',()=>counts.set(resource,(counts.get(resource) || 0)+1))
  lib.dispose();lib.dispose()
  assert.equal(counts.size,resources.size)
  assert.ok([...counts.values()].every(n=>n===1))
  await assert.rejects(lib.create({shape:'sofa'}),/encerrada/)
  const stale=createFurnitureLibrary({assetBase})
  const pending=stale.create({shape:'bed'})
  stale.dispose()
  await assert.rejects(pending,/encerrada/)
})
