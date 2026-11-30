import { Group } from 'three'
import { crescimentoDe } from '../render/petRig.js'
import { anatomy, palette, skull, trunk } from './petModels/anatomy.js'
import { makeSurface } from './petModels/surface.js'
import { face } from './petModels/face.js'
import { legs, tail } from './petModels/limbs.js'
import { wings } from './petModels/wings.js'
import { accessories } from './petModels/accessories.js'
import { motion } from './petModels/motion.js'

function build(species,pet,options) {
  const surface=makeSurface(species,options)
  const spec=anatomy[species]
  const p=palette(species,pet.colors)
  const spine=surface.joint('tronco',null,[0,spec.hip[1],0])
  const head=surface.joint('cabeca',spine,spec.head)
  const girdle=[]
  for (const side of [-1,1]) {
    for (const [name,position] of [['pelve',spec.hip],['escapula',spec.shoulder]]) {
      girdle.push(position?surface.joint(name+'.'+side,spine,[position[0]*side,position[1],position[2]]):null)
    }
  }
  const ribs=surface.joint('costelas',spine,[0,spec.hip[1],.072])
  const loin=surface.joint('lombo',spine,[0,spec.hip[1],-.14])
  const rig={spine,head,girdle,ribs,loin}
  trunk(species,spec,p,rig,surface.brush)
  skull(species,spec,p,rig,surface.brush)
  face(species,spec,p,rig,surface)
  legs(species,spec,p,rig,surface)
  tail(species,spec,p,rig,surface)
  wings(species,p,rig,surface)
  accessories(spec, p, rig, surface, pet.accessories)
  const dispose=surface.finish()
  const meshes=surface.root.children.filter(child=>child.isSkinnedMesh)
  return {meshes,root:surface.root, animate:motion(species,spec,rig), dispose}
}

/** Local Y-up companion, nose +Z. The caller exclusively owns root's world
 * transform. Time and delta are in seconds. Use detail 'scene' for small
 * on-screen pets, or 'close' to add groomed fur to the full geometry.
 * setAttention(point, weight=1) copies a target local to root (+Z forward,
 * Y up); call before update. Pass null to ease back to the current gesture.
 * update's optional sixth argument {dx,dz,dyaw} is the actual planar motion
 * since the last update, in final root-local units and signed yaw radians.
 * Omit it on teleports. The rig applies its own growth scale.
 */
export function createPetModel(pet={},options={}) {
  const root=new Group()
  let model, previousSpecies, previousColors, previousNeck, previousHat
  let closed=false
  const attention={x:0,y:0,z:0,weight:0}
  function setAttention(point, weight=1) {
    if(closed)return
    attention.weight=0
    if(!point || !Number.isFinite(weight) || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z))return
    attention.x=point.x;attention.y=point.y;attention.z=point.z
    attention.weight=Math.max(0,Math.min(1,weight))
  }
  function update(next=pet,action,timeSeconds=0,deltaSeconds,reducedMotion=false,travel) {
    if (closed) return
    pet=next || {}
    const species=Object.hasOwn(anatomy,pet.species)?pet.species:'gato'
    const colors=pet.colors?.join('|') || ''
    const neck=pet.accessories?.neck, hat=pet.accessories?.head
    if (!model || species!==previousSpecies || colors!==previousColors || neck!==previousNeck || hat!==previousHat) {
      const fresh=build(species,pet,options)
      if (model) { root.remove(model.root); model.dispose() }
      model=fresh
      root.add(model.root)
      root.name='Pet '+species
      previousSpecies=species
      previousColors=colors
      previousNeck=neck
      previousHat=hat
    }
    const growth=crescimentoDe(pet)
    model.root.scale.setScalar(.78+.22*growth)
    model.animate(pet,action,timeSeconds,deltaSeconds,reducedMotion,growth,attention,travel)
    // Room/stage measurements may cache a box for a previous pose. A folded
    // wing or lowered muzzle must still be pickable after it extends again.
    for (const mesh of model.meshes) mesh.boundingBox=null
  }
  function dispose() {
    if (closed) return
    closed=true
    model.dispose()
    root.remove(model.root)
    model=null
    root.removeFromParent()
  }
  update(pet,pet?.action,0,0)
  return {root,update,dispose,setAttention}
}
