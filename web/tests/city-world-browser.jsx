import React from 'react'
import {Color,Raycaster,Vector3} from 'three'
import {createRoot} from 'react-dom/client'
import CityWorldView from '../src/world/CityWorldView.jsx'
import {createCityScene} from '../src/world/cityScene.js'
import {CITY_PLACES} from '../src/render/cityMap.js'

const host=document.querySelector('#root')
const entered=[],planned=[],failures=[]
const base={
  avatar:{skin:'#bd8464',hair_style:'cacheado',hair_color:'#34241e',top:'xadrez',top_color:'#ad694a',bottom:'jeans',bottom_color:'#42637b',shoes_color:'#e2cda9'},
  partnerAvatar:{skin:'#edbe96',hair_style:'coque',hair_color:'#473329',top:'vestido',top_color:'#668f83',extra:'mochila'},
  partnerName:'Companhia',
  pet:{id:1,name:'Amora',species:'cachorro',colors:['#b77a48','#5d4437','#f2ddbb','#634632'],accessories:{neck:'pet_coleira'}},
  onEnter:place=>entered.push(place.code),onPlanStop:code=>planned.push(code),onFallback:()=>failures.push('fallback'),
}
let props={...base},engine,reactRoot
const query=new URL(location.href).searchParams
const integrated=query.has('ws'),useReact=query.has('react') || integrated
const views=[]
globalThis.__THREE_DEVTOOLS__=new EventTarget()
__THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{
  if(!detail.isScene)return
  const view={scene:detail};views.push(view)
  detail.onBeforeRender=(_renderer,_scene,camera)=>{view.camera=camera}
})
const activeView=()=>views.findLast(v=>v.camera && v.scene.getObjectByName('Bairro do casal'))
const position=name=>activeView()?.scene.getObjectByName(name)?.position.toArray()
function meshIdentity(name) {
  let uuid,shin,shadow=false
  activeView()?.scene.getObjectByName(name)?.traverse(node=>{
    if(node.isSkinnedMesh){uuid=node.uuid;shadow ||= node.castShadow}
    if(node.name==='Canela')shin=node.rotation.x
  })
  return {uuid,shin,shadow}
}
function refresh(){if(engine)engine.setState(props);else reactRoot.render(<CityWorldView {...props}/>)}
if(useReact)reactRoot=createRoot(host)
else{
  const canvas=document.createElement('canvas')
  canvas.id='engine-canvas';host.append(canvas)
  engine=createCityScene(canvas,error=>failures.push(error.message))
}
if(integrated){
  const [{default:City},{BrowserRouter,Routes,Route},{useStore},{setToken},{default:Shop}]=await Promise.all([
    import('../src/screens/City.jsx'),import('react-router-dom'),import('../src/store.js'),import('../src/api.js'),import('../src/screens/Shop.jsx'),import('../src/styles.css')
  ])
  setToken('fixture-local-city');useStore.getState().connect()
  window.history.replaceState(null,'','/cidade')
  reactRoot.render(<BrowserRouter><Routes>
    <Route path="/cidade" element={<City/>}/><Route path="/loja" element={<Shop/>}/>
  </Routes></BrowserRouter>)
}else refresh()
window.cityTest={
  entered,planned,failures,meshIdentity,position,
  pet(next){props={...props,pet:next};refresh()},
  inspect(){return {leg:meshIdentity('Avatar').shin,avatar:position('Avatar'),dog:position('Pet cachorro')}},
  park(code,ageSeconds){
    const at_since=Number.isFinite(ageSeconds)?new Date(Date.now()-ageSeconds*1000).toISOString():undefined
    props={...props,walk:{id:1,progress:{at:code,at_since}}};refresh()
  },
  closeFollow(){engine.view('follow');engine.setZoom(1.8)},
  petPose(){
    const scene=activeView().scene,animal=scene.getObjectByName('Pet '+props.pet.species)
    const head=animal.getObjectByName('cabeca'),spine=animal.getObjectByName('tronco')
    const leash=scene.getObjectByName('Moradores e trânsito').children.find(n=>n.isLine)
    const end=new Vector3().fromBufferAttribute(leash.geometry.attributes.position,8)
    // Measure against the rendered collar vertices, independent of the leash anchor.
    let separation=Infinity
    const collarColor=new Color('#994d3c'),color=new Color(),vertex=new Vector3()
    animal.traverse(mesh=>{
      if(!mesh.isSkinnedMesh)return
      const colors=mesh.geometry.getAttribute('color')
      for(let i=0;i<colors.count;i++){
        color.fromBufferAttribute(colors,i)
        if(Math.abs(color.r-collarColor.r)+Math.abs(color.g-collarColor.g)+Math.abs(color.b-collarColor.b)>.002)continue
        mesh.getVertexPosition(i,vertex)
        separation=Math.min(separation,end.distanceTo(mesh.localToWorld(vertex)))
      }
    })
    return {headPitch:head.rotation.x,headTilt:head.rotation.z,spinePitch:spine.rotation.x,separation,leash:leash.visible}
  },
  petHeadVisible(){
    const {scene,camera}=activeView(),dog=scene.getObjectByName('Pet '+props.pet.species)
    const point=dog.getObjectByName('cabeca').localToWorld(new Vector3(0,0,.13))
    const direction=camera.getWorldDirection(new Vector3())
    const ray=new Raycaster(point.clone().addScaledVector(direction,-30),direction,0,29.98)
    return !ray.intersectObject(scene.getObjectByName('Bairro do casal'),true).length
  },
  async petMeshBudget(){
    const count=root=>{
      let triangles=0
      root.traverse(mesh=>{if(mesh.isMesh)triangles+=(mesh.geometry.index || mesh.geometry.attributes.position).count/3})
      return triangles
    }
    const {createPetModel}=await import('../src/world/petModel3d.js')
    const reference=createPetModel(props.pet)
    try{return {city:count(activeView().scene.getObjectByName('Pet '+props.pet.species)),reference:count(reference.root)}}
    finally{reference.dispose()}
  },
  visibility(){
    const view=activeView(),direction=view.camera.getWorldDirection(new Vector3())
    const blocks=view.scene.getObjectByName('Bairro do casal')
    function samples(name,h){
      const actor=view.scene.getObjectByName(name)
      return [-.055,0,.055].map(offset=>{
        const point=actor.position.clone().add(new Vector3(offset,h,0))
        const ray=new Raycaster(point.clone().addScaledVector(direction,-30),direction,0,29.93)
        return !ray.intersectObject(blocks,true).length
      })
    }
    return [samples('Avatar',.84),samples('Pet cachorro',.34)]
  },
  gait(){
    const view=activeView(),rig=view.scene.getObjectByName('Pet cachorro'),leg=view.scene.getObjectByName('Avatar').getObjectByName('Canela')
    let angles=[]
    rig.traverse(n=>{if(n.isSkinnedMesh && !angles.length)angles=n.skeleton.bones.map(b=>b.quaternion.toArray())})
    return [leg.rotation.x,angles.flat()]
  },
  screenPlace(code){
    const p=CITY_PLACES.find(p=>p.code===code),view=activeView(),canvas=host.querySelector('canvas'),rect=canvas.getBoundingClientRect()
    const v=view.scene.position.clone().set(p.outdoor?18.15:p.x+p.w*.50,p.outdoor?.54:1.5,p.outdoor?6.48:p.y+p.d*.50).project(view.camera)
    return {x:rect.left+(v.x+1)*rect.width/2,y:rect.top+(1-v.y)*rect.height/2}
  },
  span(){const c=activeView().camera;return c.right-c.left},
  start(fraction=.2,from='casa',to='praca',duration=16000){
    const start=Date.now()-duration*fraction
    props={...props,walk:{id:1,progress:{at:from,leg:{from,to,departed_at:new Date(start).toISOString(),arrives_at:new Date(start+duration).toISOString()}}}}
    refresh()
  },
  stop(){props={...props,walk:null};refresh()},
  coordinates(code){
    const p=CITY_PLACES.find(p=>p.code===code)
    const [x,z]=p.outdoor?[18.14,6.48]:[p.x+p.w*.50,p.y+p.d*.5]
    return engine.project(x,p.outdoor?.52:1.47,z)
  },
  tapPlace(code){const p=this.coordinates(code);engine.tap(p.x,p.y)},
  tapFloor(x,z){const p=engine.project(x,.065,z);engine.tap(p.x,p.y)},
  view(mode){engine.view(mode)},
  state(){
    const point=name=>engine.scene.getObjectByName(name)?.position.toArray()
    return {pose:{...engine.pose},dog:point('Pet cachorro'),partner:point('Companhia'),car:point('Automóvel'),
      calls:engine.stats.calls,triangles:engine.stats.triangles}
  },
  reset(){if(engine)engine.dispose();else reactRoot.unmount()},
}
