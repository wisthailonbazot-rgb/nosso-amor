import * as THREE from 'three'
import { createFurnitureLibrary } from '../src/world/furniture3d.js'

// Real catalog models for sightline checks and optional visual evidence.
export async function furnish(scene) {
  const library=createFurnitureLibrary()
  const group=new THREE.Group()
  scene.add(group)
  const models=[
    ['sofa',10.5,19.5,0],['coffee_table',11,21,0],['armchair',13.6,21.6,1],['rug',11,21.3,0],
    ['tv',10.0,24.7,2],['plant_big',15.0,19.0,0],['shelf',16,20.4,0],['lamp',8.65,20.7,0],
    ['bed',23,21.6,1],['nightstand',24.8,21.6,0],['wardrobe',20.1,18.65,0],['vanity',25.4,24,2],
    ['fridge',9.5,11.6,0],['stove',11.8,11,0],['dining_table',14.2,14.2,1],
    ['chair',12.7,14.4,1],['chair',15.7,14.4,3],['washer',16.6,11.3,0],
    ['bench',24.0,12.1,0],['plant_big',26.3,11.1,0],['gardenstool',22.1,13.1,0],['lavender_planter',26.1,15.3,1],
  ]
  await Promise.all(models.map(async ([shape,x,z,dir])=>{
    const root=await library.create({shape,dir})
    root.position.set(x,0,z)
    group.add(root)
  }))
  group.updateMatrixWorld(true)
  function verifySightlines(camera,structure) {
    const forward=camera.getWorldDirection(new THREE.Vector3())
    const ray=new THREE.Raycaster()
    let count=0
    for(const shape of ['sofa','bed','stove','fridge']){
      const obj=group.getObjectByName(shape)
      const bounds=new THREE.Box3().setFromObject(obj)
      const center=bounds.getCenter(new THREE.Vector3())
      const size=bounds.getSize(new THREE.Vector3())
      for(const k of [-.27,0,.27]){
        const sample=center.clone()
        sample.x+=k*size.x
        sample.z-=k*size.z
        sample.y=Math.max(.25,sample.y)
        ray.set(sample.clone().addScaledVector(forward,-45),forward)
        ray.far=44.99
        const hits=ray.intersectObjects(structure.children,true)
        const blocker=hits.find(h=>h.object.visible && !h.object.material.transparent)
        if(blocker)throw new Error(shape+' atrás de '+blocker.object.name)
        count++
      }
    }
    return count
  }
  return {group,verifySightlines,dispose(){
    for(const obj of [...group.children])library.release(obj)
    group.removeFromParent()
    library.dispose()
  }}
}
