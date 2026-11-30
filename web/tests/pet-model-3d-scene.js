import * as THREE from 'three'
import {createPetModel} from '../src/world/petModel3d.js'

const sizes=[40,70,110]
const species=['gato','cachorro','coelho','capivara','passaro','dragao']
const labels=['Gato','Cachorro','Coelho','Capivara','Pássaro','Dragão']

function geometryInfo(model) {
  let triangles=0,bytes=0
  model.root.traverse(o=>{
    if(!o.isSkinnedMesh) return
    const {attributes,index}=o.geometry
    triangles+=index.count/3
    bytes+=index.array.byteLength
    for(const attr of Object.values(attributes)) bytes+=attr.array.byteLength
  })
  return {triangles,bytes}
}

function projectedBounds(model,camera) {
  const box=new THREE.Box3(),point=new THREE.Vector3()
  model.root.updateMatrixWorld(true)
  model.root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh) return
    for(let i=0;i<mesh.geometry.attributes.position.count;i++) {
      mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
      box.expandByPoint(point)
    }
  })
  return box
}

function coverage(a,b) {
  let intersection=0,union=0
  for(let i=3;i<a.length;i+=4) {
    intersection+=Math.min(a[i],b[i])
    union+=Math.max(a[i],b[i])
  }
  return intersection/union
}

export function compareScene({renderer,scene,plane}) {
  const pets=species.map((species,i)=>({species,id:i+1,stage:'adulto'}))
  const full=pets.map(pet=>createPetModel(pet))
  const small=pets.map(pet=>createPetModel(pet,{detail:'scene'}))
  const geometry=species.map((species,i)=>({species,default:geometryInfo(full[i]),scene:geometryInfo(small[i])}))
  const images={},samples=[]
  const cam=new THREE.OrthographicCamera(-1,1,1,-1,.05,20)
  renderer.setScissorTest(false)
  renderer.shadowMap.enabled=false
  renderer.setClearColor(0,0)
  scene.background=null
  plane.visible=false
  const pixels=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
  try {
    for(const [view,yaw] of [['tres-quartos',.70],['perfil',1.50]]) {
      const sheet=document.createElement('canvas').getContext('2d')
      const margin=100, col=135, row=122
      sheet.canvas.width=margin+6*col
      sheet.canvas.height=42+6*row
      sheet.fillStyle='#f5f2ea'
      sheet.fillRect(0,0,sheet.canvas.width,sheet.canvas.height)
      sheet.font='600 14px system-ui'
      sheet.fillStyle='#343e37'
      sizes.forEach((size,k)=>['Padrão','Scene'].forEach((name,j)=>{
        sheet.fillText(name+' · '+size+' px',margin+(k*2+j)*col+10,26)
      }))
      for(const [i,pet] of pets.entries()) {
        sheet.fillText(labels[i],12,42+(i+.5)*row)
        const pair=[full[i],small[i]]
        for(const m of pair) {
          m.update(pet,'andar',1,.033)
          m.update(pet,'andar',1.46,.46)
        }
        cam.position.set(3*Math.sin(yaw),.94,3*Math.cos(yaw))
        cam.lookAt(0,.34,0)
        cam.updateMatrixWorld(true)
        const box=projectedBounds(pair[0],cam)
        const x=(box.min.x+box.max.x)/2,y=(box.min.y+box.max.y)/2
        const longest=Math.max(box.max.x-box.min.x,box.max.y-box.min.y)
        for(const [k,size] of sizes.entries()) {
          const canvasSize=size+8
          const half=longest*canvasSize/(2*size)
          cam.left=x-half;cam.right=x+half;cam.bottom=y-half;cam.top=y+half
          cam.updateProjectionMatrix()
          pixels.canvas.width=pixels.canvas.height=canvasSize
          renderer.setSize(canvasSize,canvasSize,false)
          const masks=pair.map((m,j)=>{
            scene.add(m.root)
            renderer.render(scene,cam)
            scene.remove(m.root)
            if(renderer.info.render.calls!==2) throw Error('Unexpected scene draw count')
            sheet.drawImage(renderer.domElement,margin+(2*k+j)*col+Math.floor((col-canvasSize)/2),42+i*row+Math.floor((row-canvasSize)/2))
            pixels.clearRect(0,0,canvasSize,canvasSize)
            pixels.drawImage(renderer.domElement,0,0)
            return pixels.getImageData(0,0,canvasSize,canvasSize).data
          })
          samples.push({species:pet.species,view,size,iou:coverage(...masks)})
        }
      }
      images[view]=sheet.canvas.toDataURL().split(',')[1]
    }
  } finally {
    for(const model of [...full,...small])model.dispose()
  }
  return {geometry,samples,images}
}

export function measureAssembly() {
  const pets=species.map((species,i)=>({species,id:i+1,stage:'adulto'}))
  const build=detail=>pets.map(pet=>createPetModel(pet,{detail}))
  const dispose=models=>models.forEach(m=>m.dispose())
  const result={}
  for(const cached of [false,true]) {
    const keep=cached?build('default'):[]
    const times={default:[],scene:[]}
    try {
      // Alternate order, discard the first pair, and time construction only.
      for(let trial=0;trial<8;trial++) {
        for(const detail of trial%2?['scene','default']:['default','scene']) {
          const start=performance.now()
          const models=build(detail)
          const duration=performance.now()-start
          if(trial)times[detail].push(duration)
          dispose(models)
        }
      }
    } finally {dispose(keep)}
    result[cached?'warmAtlas':'coldAtlas']=Object.fromEntries(Object.entries(times).map(([detail,values])=>{
      const ordered=[...values].sort((a,b)=>a-b)
      return [detail,{medianMs:ordered[3],samplesMs:values}]
    }))
  }
  return result
}
