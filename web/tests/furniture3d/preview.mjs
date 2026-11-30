import * as T from 'three'
import { createFurnitureLibrary } from '../../src/world/furniture3d.js'
import { FURNITURE_SIZES } from '../../src/render/furnitureSizes.js'

const renderer = new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
renderer.setSize(448,448,false)
renderer.setClearColor(0x000000,0)
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
renderer.outputColorSpace = T.SRGBColorSpace
renderer.toneMapping = T.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.03
const scene = new T.Scene()
const camera = new T.OrthographicCamera(-2,2,2,-2,.01,45)
scene.add(new T.HemisphereLight(0xfff3df,0xb7c4cd,1.35))
const key = new T.DirectionalLight(0xfff2dd,2.55)
key.position.set(-2.6,7.5,3.4)
key.castShadow = true
key.shadow.mapSize.set(1024,1024)
Object.assign(key.shadow.camera,{left:-2.8,right:2.8,top:2.8,bottom:-2.8,near:.1,far:16})
key.shadow.camera.updateProjectionMatrix()
key.shadow.normalBias=.009
key.shadow.bias=-.0002
scene.add(key)
const fill = new T.DirectionalLight(0xd4e7ff,.86)
fill.position.set(3.2,2.6,-4)
scene.add(fill)
const floor=new T.Mesh(new T.PlaneGeometry(22,22),new T.ShadowMaterial({opacity:.15,depthWrite:false}))
floor.rotation.x=-Math.PI/2
floor.position.y=-.007
floor.receiveShadow=true
scene.add(floor)
const library=createFurnitureLibrary()
const modelPixels=document.createElement('canvas')
const pixelContext=modelPixels.getContext('2d')
const canvas=document.createElement('canvas')
canvas.width=224; canvas.height=224
const ctx=canvas.getContext('2d')
const cameraDirection = new T.Vector3(.74,.57,1).normalize()

function fit(object) {
  object.updateMatrixWorld(true)
  const bounds=new T.Box3().setFromObject(object,true)
  const center=bounds.getCenter(new T.Vector3())
  camera.position.copy(center).addScaledVector(cameraDirection,8)
  camera.lookAt(center)
  camera.updateMatrixWorld(true)
  const projected=new T.Box3()
  const vertex=new T.Vector3()
  object.traverse(mesh=>{
    if(!mesh.isMesh) return
    const matrix=new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld)
    const positions=mesh.geometry.attributes.position
    for(const i of new Set(mesh.geometry.index.array)){
      projected.expandByPoint(vertex.fromBufferAttribute(positions,i).applyMatrix4(matrix))
    }
  })
  const size=projected.getSize(new T.Vector3())
  const mid=projected.getCenter(new T.Vector3())
  const half=Math.max(size.x,size.y)*.59
  camera.left=mid.x-half
  camera.right=mid.x+half
  camera.top=mid.y+half*.975
  camera.bottom=mid.y-half*1.025
  camera.updateProjectionMatrix()
}

export const shapes=Object.keys(FURNITURE_SIZES)
function renderCutout(root,dest,adapt=true) {
  const size=dest.width, c=dest.getContext('2d')
  const resolution=size*2
  if(renderer.domElement.width!==resolution) renderer.setSize(resolution,resolution,false)
  if(modelPixels.width!==resolution || modelPixels.height!==resolution) {
    modelPixels.width=resolution;modelPixels.height=resolution
  }
  if(adapt) fit(root)
  scene.add(root)
  floor.visible=false
  renderer.shadowMap.autoUpdate=true
  renderer.render(scene,camera)
  pixelContext.clearRect(0,0,resolution,resolution)
  pixelContext.drawImage(renderer.domElement,0,0)
  // Render the shadow receiver alone from the cached shadow map, soften that
  // isolated layer, then composite the crisp silhouette at double resolution.
  root.visible=false
  floor.visible=true
  renderer.shadowMap.autoUpdate=false
  renderer.render(scene,camera)
  c.clearRect(0,0,size,size)
  c.filter='blur('+size*.021+'px)'
  c.drawImage(renderer.domElement,0,0,size,size)
  c.filter='none'
  c.drawImage(modelPixels,0,0,size,size)
  root.visible=true
  scene.remove(root)
  renderer.shadowMap.autoUpdate=true
}
export async function thumbnail(shape,dir=0,encode=true) {
  const root=await library.create({shape,dir})
  try {
    renderCutout(root,canvas)
    // The soft contact shadow dissolves before the edge of a transparent icon.
    // Use destination-in only at the margins, beyond the fitted silhouette.
    ctx.globalCompositeOperation='destination-in'
    for(const vertical of [false,true]){
      const grad=ctx.createLinearGradient(0,0,vertical?0:224,vertical?224:0)
      for(const [k,alpha] of [[0,0],[.045,1],[.955,1],[1,0]]) grad.addColorStop(k,'rgba(0,0,0,'+alpha+')')
      ctx.fillStyle=grad;ctx.fillRect(0,0,224,224)
    }
    ctx.globalCompositeOperation='source-over'
    const pixels=ctx.getImageData(0,0,224,224).data
    let opaque=0
    for(let i=3;i<pixels.length;i+=4){
      if(pixels[i]<128)continue
      const pixel=(i-3)/4,x=pixel%224,y=Math.floor(pixel/224)
      if(x<4 || x>219 || y<4 || y>219)throw Error(shape+' cortado na direção '+dir)
      opaque++
    }
    if(opaque<350)throw Error(shape+' sem silhueta na direção '+dir)
    return encode ? canvas.toDataURL('image/webp',.96).split(',')[1] : null
  } finally { library.release(root) }
}
export async function contactSheet(names, turns=false){
  const columns=turns?4:8,rows=turns?names.length:Math.ceil(names.length/columns)
  const tile=turns?224:152, caption=26
  const sheet=document.createElement('canvas')
  sheet.width=columns*tile; sheet.height=rows*(tile+caption)
  const c=sheet.getContext('2d')
  c.fillStyle='#f4f0e7';c.fillRect(0,0,sheet.width,sheet.height)
  for(let index=0;index<names.length;index++){
    for(let dir=0;dir<(turns?4:1);dir++){
      const shape=names[index],x=(turns?dir:index%columns)*tile,y=(turns?index:Math.floor(index/columns))*(tile+caption)
      c.fillStyle=(index+(turns?dir:Math.floor(index/columns)))%2?'#eae5db':'#f4f0e7'
      c.fillRect(x,y,tile,tile+caption)
      if(dir || turns) await thumbnail(shape,dir)
      if(turns) c.drawImage(canvas,x+3,y+2,tile-6,tile-6)
      else{
        const img=new Image()
        img.src='/modelos/previas/'+shape+'.webp'
        await img.decode()
        c.drawImage(img,x+3,y+2,tile-6,tile-6)
      }
      c.fillStyle='#333d3e';c.font='500 '+(turns?16:13)+'px Arial';c.textAlign='center'
      c.fillText(shape+(turns?'  ·  '+dir*90+'°':''),x+tile/2,y+tile+14)
    }
  }
  return sheet.toDataURL('image/png').split(',')[1]
}
export async function compareCloseups() {
  const reference=createFurnitureLibrary({assetBase:'/before/'})
  const shapes=['sofa','armchair','bed','rug']
  const rows=['Sofá','Poltrona','Cama de casal','Tapete']
  const shot=document.createElement('canvas')
  const cellW=500,cellH=405,headH=43
  shot.width=cellW;shot.height=cellW
  const sheet=document.createElement('canvas')
  sheet.width=cellW*2;sheet.height=cellH*shapes.length+headH
  const c=sheet.getContext('2d')
  c.fillStyle='#f0ece3';c.fillRect(0,0,sheet.width,sheet.height)
  c.fillStyle='#353e3d';c.font='600 20px Arial';c.textAlign='center'
  c.fillText('Antes',cellW/2,28);c.fillText('Depois',cellW*1.5,28)
  for(const [i,shape] of shapes.entries()) {
    const pair=await Promise.all([reference.create({shape}),library.create({shape})])
    const both=new T.Group()
    both.add(...pair);fit(both);both.clear()
    for(const [j,root] of pair.entries()){
      const x=j*cellW,y=headH+i*cellH
      c.fillStyle=i%2?'#ede8de':'#f6f2e9';c.fillRect(x,y,cellW,cellH)
      renderCutout(root,shot,false)
      c.drawImage(shot,0,(cellW-cellH)/2,cellW,cellH,x,y,cellW,cellH)
      c.textAlign='left';c.fillStyle='#3e4646';c.font='17px Arial'
      if(j===0) c.fillText(rows[i],x+17,y+27)
    }
    reference.release(pair[0]);library.release(pair[1])
  }
  reference.dispose()
  return sheet.toDataURL('image/png').split(',')[1]
}
export function shutdown(){library.dispose();floor.material.dispose();floor.geometry.dispose();renderer.dispose()}
