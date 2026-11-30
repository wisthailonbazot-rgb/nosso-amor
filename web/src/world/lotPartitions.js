import * as THREE from 'three'
import { normalizeQuarter } from './lotGeometry.js'
import { retractedDoor } from './lotDoorLeaf.js'

const paints = { rosa:'#eabdc4', azul:'#afc9d1', verde:'#aac0a7' }
const wood = '#e4c5a3', metal = '#526157'
const identity = '#ffffff'

// All modular walls share a unit box. A material gets one instanced draw even
// when windows, door leaves and posts belong to many different rooms.
class Fittings {
  constructor(root, material, geometry) {
    this.root = root
    this.material = material
    this.geometry = geometry
    this.keys = []
    this.slots = new Map()
    this.mesh = null
  }
  grow() {
    const old = this.mesh
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(16,this.keys.length*2))
    mesh.name = 'Construção/' + this.material.name
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.setColorAt(0,new THREE.Color())
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage)
    mesh.count = this.keys.length
    mesh.frustumCulled = false
    mesh.receiveShadow = true
    mesh.castShadow = !this.material.transparent
    if (old) {
      mesh.instanceMatrix.array.set(old.instanceMatrix.array)
      mesh.instanceColor.array.set(old.instanceColor.array)
      old.removeFromParent()
      old.dispose()
    }
    this.mesh = mesh
    this.root.add(mesh)
  }
  put(key,matrix,color) {
    let slot = this.slots.get(key)
    if (slot === undefined) {
      if (!this.mesh || this.keys.length === this.mesh.instanceMatrix.count) this.grow()
      slot = this.keys.length
      this.slots.set(key,slot)
      this.keys.push(key)
    }
    this.mesh.setMatrixAt(slot,matrix)
    this.mesh.setColorAt(slot,color)
    this.dirty(slot)
  }
  dirty(slot) {
    this.mesh.boundingSphere = null
    this.mesh.count = this.keys.length
    this.mesh.visible = this.mesh.count > 0
    const {instanceMatrix,instanceColor} = this.mesh
    instanceMatrix.addUpdateRange(slot*16,16)
    instanceColor.addUpdateRange(slot*3,3)
    instanceMatrix.needsUpdate = instanceColor.needsUpdate = true
  }
  remove(key) {
    const slot = this.slots.get(key)
    const last = this.keys.pop()
    this.slots.delete(key)
    if (slot < this.keys.length) {
      const from = this.keys.length
      this.mesh.instanceMatrix.array.copyWithin(slot*16,from*16,(from+1)*16)
      this.mesh.instanceColor.array.copyWithin(slot*3,from*3,(from+1)*3)
      this.keys[slot] = last
      this.slots.set(last,slot)
    }
    this.dirty(slot)
  }
}

export function createPartitionLayer(plan, materials, fullWalls, initialQuarter) {
  const root = new THREE.Group()
  root.name = 'Divisórias construídas'
  const geometry = new THREE.BoxGeometry()
  const white = new Float32Array(geometry.attributes.position.count*3).fill(1)
  geometry.setAttribute('color',new THREE.BufferAttribute(white,3))
  const batches = new Map(), snapshots = new Map(), built = new Map()
  const transform = new THREE.Object3D(), color = new THREE.Color()
  let quarter = normalizeQuarter(initialQuarter)

  // Handle-based removal leaves unrelated instances and GPU buffers in place.
  function fitting(handles,key,mat,x,y,z,w,h,d,tint=identity,yaw=0) {
    if (!batches.has(mat)) batches.set(mat,new Fittings(root,materials[mat],geometry))
    const pool = batches.get(mat)
    const id = key + '/' + handles.length
    transform.position.set(x,y+h/2,z)
    transform.rotation.y = yaw
    transform.scale.set(w,h,d)
    transform.updateMatrix()
    pool.put(id,transform.matrix,color.set(tint))
    handles.push([pool,id])
  }
  function emit(key,e) {
    const handles = []
    if (e.kind === 'post') {
      if (e.doorAxis) {
        const vertical=e.doorAxis==='v'
        fitting(handles,key,'carvalho',e.x,0,e.z,vertical?.034:.142,e.h,vertical?.142:.034,wood)
      } else {
        fitting(handles,key,'reboco',e.x,0,e.z,.142,e.h,.142,e.tint)
      }
      return handles
    }
    const v = e.axis==='v', body=.858, hw=.071
    const box = (mat,t,n,y,len,h,d,tint) => fitting(handles,key,mat,
      e.x+(v?n:t),y,e.z+(v?t:n),v?d:len,h,v?len:d,tint)
    if (e.kind==='wall') {
      const cap = e.half ? .024 : 0
      box('reboco',.5,0,0,body,e.h-cap,.132,e.tint)
      if(cap)box('carvalho',.5,0,e.h-cap,body,cap,.137,wood)
      for (const side of [-1,1]) box('carvalho',.5,side*.070,0,body,Math.min(.085,e.h*.43),.013,wood)
      return handles
    }
    if (e.kind==='window') {
      const sill=fullWalls?(e.half?.36:.71):e.h*.32
      const head=fullWalls && !e.half?1.83:e.h-.032
      box('reboco',.5,0,0,body,sill,.132,e.tint)
      box('pedra',.5,0,sill,body,.035,.191,'#f1e8d6')
      const y=sill+.035, h=head-y
      for (const t of [hw+.019,.50,1-hw-.019]) box('metal',t,0,y,.035,h,.062,metal)
      box('metal',.5,0,y,body,.022,.068,metal)
      box('metal',.5,0,head,body,.032,.072,metal)
      box('vidro',.5,-.01,y+.023,body-.04,h-.022,.009,'#b2d9d2')
      if(fullWalls && !e.half)box('reboco',.5,0,head+.032,body,e.h-head-.032,.132,e.tint)
      return handles
    }
    // Both neighboring cells may contain saved furniture. Keep the moving
    // part inside the reveal, including in section and for a half-height gate.
    const jambHeight=fullWalls && !e.half?1.96:e.h
    box('pedra',.5,0,.001,body,.009,.139,'#ebe1ce')
    for(const t of [hw+.019,1-hw-.019])box('carvalho',t,0,.012,.038,jambHeight-.012,.034,wood)
    if(fullWalls && !e.half){
      box('carvalho',.5,0,jambHeight,body,.063,.15,wood)
      box('reboco',.5,0,jambHeight+.063,body,e.h-jambHeight-.063,.132,e.tint)
    }
    const leafHeight=fullWalls && !e.half?1.90:Math.max(.07,e.h-.065)
    retractedDoor(box,hw+.038,.014,leafHeight,wood)
    return handles
  }
  function remove(entry) {
    for(const [pool,id] of entry.handles)pool.remove(id)
  }
  function rebuildChanged() {
    const next=new Map()
    const cameraX=quarter<2?1:-1, cameraZ=quarter===0 || quarter===3?1:-1
    for(const [code,specs] of snapshots){
      const room=plan.byCode.get(code), tint=paints[room.wall] || '#e4dfcb'
      for(const {axis,col,row,kind,half} of specs){
        const v=axis==='v', x=room.x+col, z=room.y+row
        const near=v?(col-room.w/2)*cameraX>=0:(row-room.h/2)*cameraZ>=0
        const sectionHeight=kind==='window'?(near?.29:.52):kind==='door'?(near?.17:.39):(near?.15:.29)
        const h=fullWalls?(half?1.06:2.14):sectionHeight*(half?.68:1)
        const key=axis+'/'+x+'/'+z
        next.set(key,{kind,axis,x,z,h,tint,half})
        for(const [px,pz] of [[x,z],[x+Number(!v),z+Number(v)]]){
          const point='p/'+px+'/'+pz
          const previous=next.get(point)
          // A freestanding door has a slim timber frame. Keep the full pier
          // where wall, window or perpendicular runs actually meet.
          const doorAxis=kind==='door' && (!previous || previous.doorAxis===axis)?axis:null
          next.set(point,{kind:'post',x:px,z:pz,h:Math.max(previous?.h??0,h),
            tint:previous && previous.h>=h?previous.tint:tint,doorAxis})
        }
      }
    }
    for(const [key,entry] of built)if(!next.has(key)){remove(entry);built.delete(key)}
    for(const [key,e] of next){
      const prev=built.get(key)
      if(prev && prev.kind===e.kind && prev.h===e.h && prev.tint===e.tint && prev.doorAxis===e.doorAxis)continue
      if(prev)remove(prev)
      built.set(key,{...e,handles:emit(key,e)})
    }
  }
  function setPartitions(rooms=[]) {
    for(const incoming of rooms){
      const room=plan.byCode.get(incoming.code)
      if(!room || room.outdoor)continue
      const unique=new Map()
      for(const p of incoming.partitions || []){
        const {axis,col,row,kind}=p, v=axis==='v'
        if(!['h','v'].includes(axis) || !['wall','window','door'].includes(kind) ||
           !Number.isInteger(col) || !Number.isInteger(row) || col<Number(v) || row<Number(!v) ||
           col>=room.w || row>=room.h)continue
        unique.set(axis+'/'+col+'/'+row,{axis,col,row,kind,half:p.height==='half'})
      }
      snapshots.set(room.code,[...unique.values()])
    }
    rebuildChanged()
  }
  setPartitions(plan.rooms)
  return {root,setPartitions,setViewQuarter(value){
    const q=normalizeQuarter(value)
    if(quarter!==q){quarter=q;if(!fullWalls)rebuildChanged()}
  },dispose(){
    for(const b of batches.values())b.mesh?.dispose()
    geometry.dispose()
    snapshots.clear();built.clear();batches.clear()
    root.removeFromParent();root.clear()
  }}
}
