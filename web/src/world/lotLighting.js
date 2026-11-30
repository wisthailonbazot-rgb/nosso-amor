import { Color, DirectionalLight, Fog, HemisphereLight, Vector3 } from 'three'
import { createLotReflections } from './lotReflections.js'

// Local time selects an initial light. Players can inspect the same materials
// in sun or lamplight while decorating, independently of server-side pet time.
export const LIGHT_PERIODS = {
  manha: {label:'Manhã', sky:0xc4dbe0, ground:0xae916e, ambient:1.77, sun:0xffe1b0, power:2.55, offset:[-17,22,9], haze:0xc3d0bf},
  tarde: {label:'Tarde', sky:0xcad9e6, ground:0xb9967f, ambient:1.65, sun:0xffdfac, power:2.85, offset:[-14,19,-7], haze:0xd9d9bc},
  noite: {label:'Noite', sky:0xa9c4e3, ground:0x937f75, ambient:1.14, sun:0xcadcf2, power:1.38, offset:[-8,14,12], haze:0x627586},
}

export function localLightPeriod(date=new Date()) {
  const hour=date.getHours()
  return hour<6 || hour>=19 ? 'noite' : hour<12 ? 'manha' : 'tarde'
}

export function createLotLighting(scene) {
  const reflections=createLotReflections(scene)
  const ambient=new HemisphereLight(), sun=new DirectionalLight()
  sun.castShadow=true
  sun.shadow.mapSize.set(1024,1024)
  Object.assign(sun.shadow.camera,{left:-19,right:19,top:19,bottom:-19,near:.5,far:85})
  sun.shadow.bias=-.0004
  sun.shadow.normalBias=.025
  sun.shadow.camera.updateProjectionMatrix()
  scene.add(ambient,sun,sun.target)
  const target=new Vector3(15,0,17),sunOffset=new Vector3()
  let radius=19
  function setPeriod(key) {
    const p=LIGHT_PERIODS[key] || LIGHT_PERIODS.tarde
    reflections.setPeriod(key)
    ambient.color.setHex(p.sky);ambient.groundColor.setHex(p.ground);ambient.intensity=p.ambient
    sun.color.setHex(p.sun);sun.intensity=p.power
    sunOffset.fromArray(p.offset).multiplyScalar(1.45)
    sun.position.copy(target).add(sunOffset)
    sun.target.position.copy(target)
    scene.background=new Color(p.haze)
    scene.fog=new Fog(p.haze,74,118)
  }
  function frame(center,span) {
    // Snap the light's projection to a coarse lattice while following a pet.
    // A stable projection gives chair legs and paws a sharper contact shadow.
    const nextRadius=Math.max(5,Math.min(29,Math.ceil(span*.70)))
    const step=Math.max(.125,nextRadius/32)
    const x=Math.round(center.x/step)*step,z=Math.round(center.z/step)*step
    if(x===target.x && z===target.z && radius===nextRadius)return false
    radius=nextRadius;target.set(x,0,z)
    sun.target.position.copy(target);sun.position.copy(target).add(sunOffset)
    Object.assign(sun.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius})
    sun.shadow.camera.updateProjectionMatrix()
    return true
  }
  return {setPeriod,frame,dispose(){reflections.dispose();sun.shadow.dispose();sun.removeFromParent();sun.target.removeFromParent();ambient.removeFromParent()}}
}
