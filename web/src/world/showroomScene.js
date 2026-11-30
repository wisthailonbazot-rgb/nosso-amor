import {
 ACESFilmicToneMapping, Box3, CanvasTexture, Color, DirectionalLight, HemisphereLight, Mesh,
 MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PCFShadowMap, PlaneGeometry,
 Scene, Vector3, WebGLRenderer,
} from 'three'
import {acquireReflectionMap,radianceRange} from './lotReflectionMap.js'
import {createFurnitureLibrary} from './furniture3d.js'

export function mountShowroom(host,item,onError,onReady) {
  const canvas=document.createElement('canvas')
  const renderer=new WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'})
  host.append(canvas)
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=PCFShadowMap
  renderer.toneMapping=ACESFilmicToneMapping
  renderer.setPixelRatio(Math.min(3,Math.max(1.5,window.devicePixelRatio || 1)))
  const scene=new Scene(), camera=new OrthographicCamera(-2,2,2,-2,.01,45)
  scene.background=new Color('#e2dece')
  const light=new DirectionalLight(0xffecd3,2.2)
  light.position.set(-3,6,4);light.castShadow=true
  light.shadow.mapSize.set(1024,1024);light.shadow.normalBias=.009
  Object.assign(light.shadow.camera,{left:-3,right:3,top:3,bottom:-3})
  scene.add(light,new HemisphereLight(0xfff7e9,0xc4bab0,1.35))
  const sky=acquireReflectionMap()
  scene.environment=sky.texture
  scene.environmentIntensity=.48*radianceRange
  const ground=new Mesh(new PlaneGeometry(80,80),new MeshStandardMaterial({color:0xd7cbb3,roughness:.91}))
  ground.rotation.x=-Math.PI/2;ground.position.y=-.008;ground.receiveShadow=true;scene.add(ground)
  const shade=document.createElement('canvas');shade.width=shade.height=96
  const ink=shade.getContext('2d'),halo=ink.createRadialGradient(48,48,3,48,48,48)
  halo.addColorStop(0,'rgba(40,31,23,.40)');halo.addColorStop(.6,'rgba(40,31,23,.21)');halo.addColorStop(1,'rgba(40,31,23,0)')
  ink.fillStyle=halo;ink.fillRect(0,0,96,96)
  const contact=new Mesh(new PlaneGeometry(1,1),new MeshBasicMaterial({map:new CanvasTexture(shade),transparent:true,depthWrite:false}))
  contact.rotation.x=-Math.PI/2;contact.position.y=-.004;scene.add(contact)
  const library=createFurnitureLibrary()
  const meta=item.metadata
  let dead=false,model=null,yaw=.64,pitch=.40,radius=1.45,center=new Vector3(),gesture=null,frame=0
  function render(){
   if(dead || !model)return
   const w=host.clientWidth,h=host.clientHeight
   if(!w || !h)return
   const ratio=renderer.getPixelRatio()
   if(canvas.width!==Math.floor(w*ratio) || canvas.height!==Math.floor(h*ratio))renderer.setSize(w,h,false)
   const aspect=w/h
   const half=radius/Math.min(1,aspect)
   camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half
   camera.updateProjectionMatrix()
   camera.position.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)).multiplyScalar(9).add(center)
   camera.lookAt(center)
   renderer.render(scene,camera)
  }
  function queueRender(){
   if(!frame)frame=requestAnimationFrame(()=>{frame=0;render()})
  }
  const down=e=>{
   if(e.button!==0 || !e.isPrimary || gesture)return
   gesture=[e.pointerId,e.clientX,e.clientY]
   try{canvas.setPointerCapture(e.pointerId)}catch{/* gesture ended */}
  }
  const move=e=>{
   if(!gesture || e.pointerId!==gesture[0])return
   yaw-=(e.clientX-gesture[1])*.015;pitch=Math.max(.12,Math.min(1.10,pitch+(e.clientY-gesture[2])*.009))
   gesture=[e.pointerId,e.clientX,e.clientY];queueRender()
  }
  const up=e=>{if(gesture?.[0]===e.pointerId)gesture=null}
  const lost=e=>{e.preventDefault();if(!dead)onError()}
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move)
  canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up)
  canvas.addEventListener('lostpointercapture',up)
  canvas.addEventListener('webglcontextlost',lost)
  const obs=new ResizeObserver(render);obs.observe(host)
  library.create({shape:meta.shape,w:meta.width,d:meta.height,dir:0}).then(obj=>{
   if(dead){library.release(obj);return}
   model=obj;scene.add(model)
   const box=new Box3().setFromObject(model),size=box.getSize(new Vector3())
   box.getCenter(center)
   // Wall-mounted pieces are presented at tabletop height in the showroom.
   model.position.y-=box.min.y;center.y-=box.min.y
   contact.position.x=center.x;contact.position.z=center.z
   contact.scale.set(Math.max(.25,size.x*1.23),Math.max(.2,size.z*1.30),1)
   radius=Math.max(.3,Math.hypot(size.x,size.z)*.55,size.y*.63)*1.08
   render();onReady()
  }).catch(()=>{if(!dead)onError()})
  return {
    turn(step){yaw+=step*Math.PI/4;render()},
    dispose(){
     dead=true;cancelAnimationFrame(frame);obs.disconnect()
     canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move)
     canvas.removeEventListener('pointerup',up);canvas.removeEventListener('pointercancel',up)
     canvas.removeEventListener('lostpointercapture',up)
     canvas.removeEventListener('webglcontextlost',lost)
     if(model)library.release(model)
     library.dispose();ground.geometry.dispose();ground.material.dispose();light.shadow.dispose()
     scene.environment=null;sky.dispose()
     contact.geometry.dispose();contact.material.map.dispose();contact.material.dispose()
     renderer.dispose();renderer.forceContextLoss();canvas.remove()
    }
  }
}
