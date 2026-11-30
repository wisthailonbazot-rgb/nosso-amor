import * as T from 'three'
import { buildHousePlan, roomDoorCells } from '../src/render/housePlan.js'
import { createLotArchitecture } from '../src/world/lotArchitecture.js'
import { createFurnitureLibrary } from '../src/world/furniture3d.js'
import { createLotLighting } from '../src/world/lotLighting.js'

const door = {a:'sala', b:'quintal', x:8, y:22, axis:'v'}
const yard = {code:'quintal', x:8, y:0, w:14, h:10, unlocked:true, outdoor:true}
const chairSpec = {shape:'armchair', id:1, w:1, d:2, dir:3}

// Recover the rectangular oak leaf from the *rendered* merged geometry.
// Its four bottom corners define the real oriented box, including its thickness.
function leafMatrix(root) {
  const p = root.getObjectByName('Lote/carvalho').geometry.attributes.position
  const points = []
  for (let i=0;i<p.count;i++) {
    const v = new T.Vector3().fromBufferAttribute(p,i)
    if (Math.abs(v.y-.032)>.00001 || Math.abs(v.x-8)>1 || Math.abs(v.z-22.1)>.9) continue
    if (!points.some(q=>q.distanceToSquared(v)<1e-10)) points.push(v)
  }
  if(points.length!==4) throw Error('Esperava quatro cantos na folha da entrada, encontrei '+points.length)
  const origin=points[0], sorted=points.slice(1).sort((a,b)=>a.distanceToSquared(origin)-b.distanceToSquared(origin))
  const thickness=sorted[0].clone().sub(origin), width=sorted[1].clone().sub(origin)
  const center=origin.clone().addScaledVector(width,.5).addScaledVector(thickness,.5)
  center.y+=1.86/2
  return new T.Matrix4().makeBasis(width,new T.Vector3(0,1.86,0),thickness).setPosition(center)
}

const unitBox=new T.Box3(new T.Vector3(-.5,-.5,-.5),new T.Vector3(.5,.5,.5))
function triangleContact(mesh, matrices) {
  mesh.updateWorldMatrix(true,false)
  const {index,attributes:{position}}=mesh.geometry
  let hits=0
  const tri=new T.Triangle()
  for(const m of matrices){
    const toBox=m.clone().invert().multiply(mesh.matrixWorld)
    for(let i=0;i<index.count;i+=3){
      for(const [j,vertex] of [tri.a,tri.b,tri.c].entries())vertex.fromBufferAttribute(position,index.getX(i+j)).applyMatrix4(toBox)
      if(unitBox.intersectsTriangle(tri))hits++
    }
  }
  return hits
}

function partitionBoxes(root) {
  const group=root.getObjectByName('Divisórias construídas')
  const matrices=[]
  for(const mesh of group.children)for(let i=0;i<mesh.count;i++){
    const m=new T.Matrix4()
    mesh.getMatrixAt(i,m)
    matrices.push(m)
  }
  return matrices
}

export async function proveDoors(canvas) {
  const library=createFurnitureLibrary()
  const chair=await library.create(chairSpec), table=await library.create({shape:'coffee_table',dir:0})
  const scene=new T.Scene(), sun=createLotLighting(scene)
  const r=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true})
  r.setSize(740,470);r.toneMapping=T.ACESFilmicToneMapping;r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap
  sun.setPeriod('tarde')
  const camera=new T.OrthographicCamera(-3.75,3.75,3.75*470/740,-3.75*470/740,.05,130)
  let shell,room,mode
  function setup(which,options={}){
    shell?.dispose()
    mode=which
    const col=options.col ?? (which==='modular'?3:0), row=options.row ?? (which==='vizinha'?2:3)
    const dir=options.dir ?? 3
    chair.children[0].rotation.y=-dir*Math.PI/2
    const w=dir%2?1:2, d=dir%2?2:1
    const item={...chairSpec,col,row,dir,w,d}
    const furniture=[item,{shape:'coffee_table',id:2,col:2,row:4,w:2,d:1,dir:0}]
    if(which==='modular')furniture[1].col=6
    room={code:'sala',x:8,y:18,w:10,h:8,unlocked:true,items:furniture,
      partitions:which==='modular'?[{axis:'v',col:3,row:4,kind:'door'}]:[]}
    const plan=buildHousePlan([room,yard],[door])
    shell=createLotArchitecture(plan,{fullWalls:which==='modular'})
    scene.add(shell.root)
    scene.add(chair,table)
    chair.position.set(room.x+col+w/2,0,room.y+row+d/2)
    table.position.set(room.x+furniture[1].col+1,0,22.5)
    scene.updateMatrixWorld(true)
    const bounds=new T.Box3().setFromObject(chair,true), leaf=leafMatrix(shell.root)
    const doorBounds=unitBox.clone().applyMatrix4(leaf)
    const reserved=roomDoorCells(plan.rooms,[door],room.code)
    let legal=true
    for(let z=row;z<row+d;z++)for(let x=col;x<col+w;x++)if(reserved.has(x+':'+z))legal=false
    const boxes=which==='modular'?partitionBoxes(shell.root):[leaf]
    let contact=0
    chair.traverse(mesh=>{if(mesh.isMesh)contact+=triangleContact(mesh,boxes)})
    return {which,item,legal,chair:[bounds.min.toArray(),bounds.max.toArray()],
      exteriorLeaf:[doorBounds.min.toArray(),doorBounds.max.toArray()],contact,clearWidth:clearWidth()}
  }
  function draw(q,match=false,capture=true){
    shell.setViewQuarter(q)
    const aim=match?new T.Vector3(8,0,26):new T.Vector3(mode==='modular'?11.3:8.95,.72,22.28)
    const az=Math.PI/4+q*Math.PI/2, el=37*Math.PI/180
    if(match){
      const unit=25.7*Math.SQRT2
      Object.assign(camera,{left:-23/unit,right:(508-23)/unit,top:322/unit,bottom:(322-640)/unit})
      r.setSize(508,640)
    }else{
      Object.assign(camera,{left:-3.75,right:3.75,top:3.75*470/740,bottom:-3.75*470/740})
      r.setSize(740,470)
    }
    camera.position.set(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el)).multiplyScalar(55).add(aim)
    camera.lookAt(aim);camera.updateProjectionMatrix()
    sun.frame(aim,8)
    r.render(scene,camera)
    return capture?canvas.toDataURL('image/png').split(',')[1]:null
  }
  function clearWidth(){
    const modular=mode==='modular'
    const meshes=modular?shell.root.getObjectByName('Divisórias construídas').children:shell.root.children.filter(n=>n.isMesh)
    const scan=new T.Raycaster()
    const direction=new T.Vector3(1,0,0), origin=new T.Vector3()
    scan.far=1.98
    // Expand from the portal center to the first architectural obstruction.
    function clear(along){
      return [.12,.55,.975,1.1,1.78].every(y=>{
        scan.set(origin.set(modular?10.01:7.01,y,22+along),direction)
        return !scan.intersectObjects(meshes,false).length
      })
    }
    if(!clear(.5))return 0
    let width=0
    for(const side of [-1,1])for(let i=1;i<=50 && clear(.5+side*i/100);i++)width++
    return width/100
  }
  return {setup,draw,dispose(){
    shell?.dispose();sun.dispose();library.release(chair);library.release(table);library.dispose();r.dispose()
  }}
}
