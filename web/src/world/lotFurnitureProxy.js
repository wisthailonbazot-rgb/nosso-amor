import {BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Vector3} from 'three'
import {comEspiao, NA_PAREDE, SHAPES} from '../render/furniture.js'
import {FURNITURE_SIZES} from '../render/furnitureSizes.js'

// A handful of local drawings express their identifying details in screen
// pixels. Keep those details volumetric so they also work from behind.
function overlayParts(shape,W,D,box) {
  if(shape==='swing'){
    for(const x of [W/2-.43,W/2+.40])box(x,.47,.034,.034,.54,.97,'#665b50')
    box(W/2-.50,.31,1,.35,.46,.08,'#c98a4b')
  }else if(shape==='clothesline'){
    box(.11,.48,W-.22,.025,1.36,.024,'#ddd4c7')
    for(const [i,color] of ['#e8879b','#5bb9e8','#f2c53d'].entries())
      box(W*(i+1)/4-.18,.47,.36,.036,.91,.45,color)
  }else if(shape==='garden'){
    for(let x=.3;x<W;x+=.5)for(let z=.3;z<D;z+=.5){
      box(x-.022,z-.022,.045,.045,.19,.13,'#4c7c3d')
      box(x-.10,z-.04,.20,.08,.29,.06,'#7ead52')
    }
  }else if(shape==='lavender_planter'){
    for(const x of [.32,.76,1.19,1.64])for(const dx of [-.10,0,.10]){
      box(x+dx,.50,.025,.025,.52,.28,'#476b54')
      box(x+dx-.025,.48,.077,.07,.78,.11,'#84669f')
    }
  }else if(shape==='clock'){
    box(W/2-.02,.166,.035,.018,1.50,.20,'#3f3444')
    box(W/2-.14,.166,.14,.018,1.48,.035,'#3f3444')
  }else if(shape==='record_player'){
    for(const [dx,w,d] of [[0,.46,.26],[.04,.38,.35],[.10,.26,.40]])
      box(.18+dx,.36-d/2,w,d,.34,.012,'#302c32')
    box(.36,.32,.10,.09,.352,.012,'#ac725c')
  }
}

export function createLotFurnitureProxy(item) {
  const shape=item.shape
  if(!Object.hasOwn(SHAPES,shape) || !Object.hasOwn(FURNITURE_SIZES,shape))return null
  const [W,D]=FURNITURE_SIZES[shape],parts=[]
  function box(x,z,w,d,y,h,color){
    if(w>0 && d>0 && h>0)parts.push({x,z,w,d,y,h,color})
  }
  const spy={W,D,box,flat:(x,z,w,d,y,color)=>box(x,z,w,d,y-.002,.002,color),
    outlineFlat(){},screen:()=>[0,0],overlay(){}}
  comEspiao(spy,()=>SHAPES[shape](null,{...item,w:W,d:D,dir:0,col:0,row:0},null,0))
  overlayParts(shape,W,D,box)
  if(!parts.length)return null
  const turn=((item.dir || 0)%4+4)%4
  const width=(turn%2?item.d:item.w) ?? W,depth=(turn%2?item.w:item.d) ?? D
  const xmin=Math.min(...parts.map(p=>p.x)),xmax=Math.max(...parts.map(p=>p.x+p.w))
  const zmin=Math.min(...parts.map(p=>p.z)),zmax=Math.max(...parts.map(p=>p.z+p.d))
  const bottom=Math.min(...parts.map(p=>p.y))
  const sx=width/Math.max(W,xmax-xmin),sz=depth/Math.max(D,zmax-zmin)
  const mesh=new InstancedMesh(new BoxGeometry(),new MeshLambertMaterial(),parts.length)
  const matrix=new Matrix4(),paint=new Color()
  for(const [i,p] of parts.entries()){
    matrix.makeScale(p.w*sx,p.h,p.d*sz)
    matrix.setPosition((p.x+(p.w-xmax-xmin)/2)*sx,p.y-bottom+p.h/2,(p.z+(p.d-zmax-zmin)/2)*sz)
    mesh.setMatrixAt(i,matrix)
    // The pool's pale ripple is a solid sliver in the single opaque draw.
    const rgb=p.color.replace(/^rgba\(([^,]+,[^,]+,[^,]+),[^)]+\)$/,'rgb($1)')
    mesh.setColorAt(i,paint.set(rgb))
  }
  mesh.castShadow=mesh.receiveShadow=true
  mesh.rotation.y=-turn*Math.PI/2
  const root=new Group()
  root.name=shape
  root.userData.lightweight=true
  if(NA_PAREDE.has(shape)){
    const gap=(depth-(zmax-zmin)*sz)/2
    root.userData.wallMount=new Vector3(0,bottom,-gap+.008).applyEuler(mesh.rotation)
  }
  root.add(mesh)
  root.userData.dispose=()=>{
    root.removeFromParent();root.clear()
    mesh.dispose();mesh.geometry.dispose();mesh.material.dispose()
    delete root.userData.dispose
  }
  return root
}
