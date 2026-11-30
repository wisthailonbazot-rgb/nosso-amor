import assert from 'node:assert/strict'
import test from 'node:test'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {createFurnitureLibrary} from './src/world/furniture3d.js'
import {Box3,Color,Group,Matrix4,Vector3} from 'three'
import {FURNITURE_SIZES} from './src/render/furnitureSizes.js'
import {NA_PAREDE} from './src/render/furniture.js'
import {createLotFurnitureProxy} from './src/world/lotFurnitureProxy.js'
import {createLotFurniture} from './src/world/lotFurniture.js'

test('61 versões locais em quatro giros, cores, parede, footprint e descarte',()=>{
  for(const [shape,[w,d]] of Object.entries(FURNITURE_SIZES)){
    for(let dir=0;dir<4;dir++){
      const width=dir%2?d:w,depth=dir%2?w:d
      const root=createLotFurnitureProxy({shape,w:width,d:depth,dir,color:'#70a860'})
      const mesh=root.children[0]
      assert.ok(mesh.isInstancedMesh && mesh.count>0 && mesh.instanceColor,shape)
      const box=new Box3().setFromObject(root),size=box.getSize(new Vector3())
      const center=box.getCenter(new Vector3())
      assert.ok(Math.abs(center.x)+Math.abs(center.z)<.0001 && Math.abs(box.min.y)<.0001,shape)
      assert.ok(size.x<=width+.0001 && size.z<=depth+.0001,shape+' cabe no giro '+dir)
      const front=new Vector3(0,0,1).applyEuler(mesh.rotation)
      if(NA_PAREDE.has(shape)){
        const wall=root.userData.wallMount
        assert.ok(wall.y>.5 && Math.abs(wall.dot(front)-(dir%2?size.x:size.z)/2+d/2-.008)<.0001)
      }
      if(shape==='sofa'){
        const color=new Color(),matrix=new Matrix4()
        let back
        for(let i=0;i<mesh.count;i++){
          mesh.getColorAt(i,color)
          if(color.getHex()===0x70a860){
            mesh.getMatrixAt(i,matrix);back=new Vector3().setFromMatrixPosition(matrix).applyEuler(mesh.rotation)
          }
        }
        assert.ok(back && back.dot(front)<-.20,'encosto com a cor da peça atrás do assento')
      }
      let disposed=0
      for(const resource of [mesh,mesh.geometry,mesh.material])resource.addEventListener('dispose',()=>disposed++)
      root.userData.dispose()
      assert.equal(disposed,3);assert.equal(root.children.length,0)
    }
  }
})

test('reconciliação preserva o substituto e descarta retornos tardios',async()=>{
  const parent=new Group(),promises=[],released=[],statuses=[]
  const library={create:()=>new Promise((ok,fail)=>promises.push({ok,fail})),
    release:model=>{released.push(model);model.removeFromParent()}}
  const control=createLotFurniture({library,parent,place:e=>e.root.position.x=e.item.col,
    onChange(){},onStatus:s=>statuses.push(s)})
  const sofa={shape:'sofa',id:1,col:2,row:0,w:3,d:1,dir:0}
  const plan=(...items)=>({rooms:[{code:'sala',items}]})
  const tick=()=>new Promise(done=>setImmediate(done))
  control.setItems(plan(sofa))
  promises[0].fail();await tick()
  const first=parent.children[0]
  assert.ok(first.userData.lightweight)
  for(let i=0;i<10;i++)control.setItems(plan({...sofa,col:4}))
  assert.equal(parent.children[0],first);assert.equal(first.position.x,4)
  control.setItems(plan({...sofa,w:1,d:3,dir:1}))
  assert.equal(promises.length,1)
  assert.equal(first.children.length,0)
  const rotated=parent.children[0]
  control.retry();control.retry()
  assert.equal(promises.length,2)
  assert.equal(parent.children[0],rotated)
  control.setItems(plan())
  assert.equal(rotated.children.length,0)
  const late=new Group();promises[1].ok(late);await tick()
  assert.deepEqual(released,[late]);assert.equal(parent.children.length,0)
  control.setItems(plan(sofa));promises[2].fail();await tick()
  const last=parent.children[0]
  control.retry();control.dispose();control.dispose()
  assert.equal(last.children.length,0)
  const afterExit=new Group();promises[3].ok(afterExit);await tick()
  assert.deepEqual(released,[late,afterExit])
  const count=statuses.length;control.retry();control.setItems(plan(sofa));assert.equal(statuses.length,count)
})

test('online antes do erro pendente recupera uma única vez',async()=>{
  const pending=[],parent=new Group()
  const library={create:()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),release(){}}
  const control=createLotFurniture({library,parent,place(){},onChange(){},onStatus(){}})
  const plan={rooms:[{code:'sala',items:[{shape:'sofa',id:9,w:3,d:1}]}]}
  control.setItems(plan)
  control.retry(true);control.retry(true)
  assert.equal(pending.length,1)
  pending[0].reject();await new Promise(done=>setImmediate(done))
  const proxy=parent.children[0]
  assert.ok(proxy.userData.lightweight);assert.equal(pending.length,2)
  control.retry(true);control.retry(true)
  pending[1].reject();await new Promise(done=>setImmediate(done))
  control.setItems(plan)
  assert.equal(pending.length,2);assert.equal(parent.children[0],proxy)
  control.dispose()
})

test('dois sofás em uma transferência, inclusive quem chegou durante a reconexão',async()=>{
  const downloads=[],parent=new Group(),tick=()=>new Promise(done=>setImmediate(done))
  let source
  const library={async create(){
    if(!source)source=new Promise((resolve,reject)=>downloads.push({resolve,reject}))
      .catch(error=>{source=null;throw error})
    await source
    return new Group()
  },release(root){root.removeFromParent()}}
  const control=createLotFurniture({library,parent,place(){},onChange(){},onStatus(){}})
  const sofa={id:1,shape:'sofa',w:3,d:1,dir:0}
  const plan={rooms:[{code:'sala',items:[sofa]}]}
  control.setItems(plan);control.retry(true)
  plan.rooms[0].items.push({...sofa,id:2})
  control.setItems(plan)
  downloads[0].reject();await tick()
  assert.equal(downloads.length,2);assert.equal(parent.children.length,2)
  assert.ok(parent.children.every(n=>n.userData.lightweight))
  downloads[1].resolve();await tick()
  assert.equal(downloads.length,2);assert.equal(parent.children.length,2)
  assert.ok(parent.children.every(n=>!n.userData.lightweight))
  control.dispose()
})

test('sala, troca para quarto e visão do lote repriorizam as vagas por forma',async()=>{
  const parent=new Group(),started=[],sources=new Map(),pending=new Map(),cancelled=[],released=[]
  let peak=0
  const library={
    async create(item){
      if(!sources.has(item.shape)){
        started.push(item.shape)
        sources.set(item.shape,new Promise((ok,fail)=>pending.set(item.shape,{ok,fail})))
        peak=Math.max(peak,pending.size)
      }
      await sources.get(item.shape)
      const root=new Group();root.name=item.shape;return root
    },
    release(root){released.push(root);root.removeFromParent()},
    cancel(shape){if(pending.has(shape))cancelled.push(shape)},
  }
  const control=createLotFurniture({library,parent,place(){},onStatus(){},onChange(){}})
  const room=(code,shapes)=>({code,items:shapes.map((shape,id)=>({shape,id,w:FURNITURE_SIZES[shape][0],d:FURNITURE_SIZES[shape][1]}))})
  const rooms=[room('cozinha',['fridge','chair','stove']),room('sala',['sofa','table','chair','desk']),
    room('quarto',['bed','nightstand']),room('quintal',['tree','pool'])]
  const done=async shape=>{const job=pending.get(shape);pending.delete(shape);job.ok();await new Promise(r=>setImmediate(r))}
  control.setItems({rooms},'sala')
  assert.deepEqual(started,['sofa','chair'])
  control.setFocus('quarto');assert.equal(started.at(-1),'bed')
  control.setFocus(null)
  await done('chair')
  assert.ok(started.includes('tree'),'visão do lote atende cômodo ainda vazio')
  assert.equal(parent.children.filter(n=>n.name==='chair').length,2)
  control.setItems({rooms:rooms.slice(0,3)},'quarto')
  assert.deepEqual(cancelled,['tree'])
  await done('tree')
  assert.ok(released.some(n=>n.name==='tree'))
  assert.ok(!started.includes('pool'),'pedido enfileirado removido')
  await done('bed')
  assert.ok(started.includes('nightstand'))
  while(pending.size)await done(pending.keys().next().value)
  const ready=[...parent.children]
  control.setItems({rooms:rooms.slice(0,3)},'sala');control.setFocus(null)
  assert.deepEqual(parent.children,ready)
  assert.equal(new Set(started).size,started.length)
  assert.equal(peak,4)
  control.dispose()
})

test('remove e sai durante a transferência HTTP, sem invalidar a próxima instância', {timeout:8000},async t=>{
  const payload=await readFile(new URL('./public/modelos/moveis/vase.glb',import.meta.url))
  const received=[],aborted=[]
  let slow=true
  const server=createServer((req,res)=>{
    const key=req.url
    received.push(key)
    res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':payload.length})
    if(!slow){res.end(payload);return}
    res.write(payload.subarray(0,8))
    res.on('close',()=>{if(!res.writableEnded)aborted.push(key)})
  })
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>{server.closeAllConnections();return new Promise(done=>server.close(done))})
  const library=createFurnitureLibrary({assetBase:'http://127.0.0.1:'+server.address().port+'/',cancellable:true})
  t.after(()=>library.dispose())
  async function until(check){
    const deadline=Date.now()+2500
    while(!check() && Date.now()<deadline)await new Promise(done=>setTimeout(done,10))
    assert.ok(check())
  }
  const stale=library.create({shape:'vase'})
  await until(()=>received.length===1)
  library.cancel('vase')
  slow=false
  const next=library.create({shape:'vase'})
  await assert.rejects(stale,{name:'AbortError'})
  await until(()=>aborted.length===1)
  const [model,again]=await Promise.all([next,library.create({shape:'vase'})])
  assert.equal(received.length,2)
  library.release(model);library.release(again)
  slow=true
  const afterExit=library.create({shape:'bed'})
  await until(()=>received.length===3)
  library.dispose()
  await assert.rejects(afterExit,{name:'AbortError'})
  await until(()=>aborted.length===2)
  assert.deepEqual(aborted,['/vase.glb','/bed.glb'])
})
