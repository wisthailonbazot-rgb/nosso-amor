export function usesPawTravel(species,action) {
  return (species==='gato' || species==='cachorro') && (action==='andar' || action==='correr')
}

// Positions are in scene units. The rig expects translation in the final
// local axes, before its own growth transform, and the shortest yaw in radians.
export function placeScenePet(root,x,y,z,yaw,travel) {
  if(travel){
    const dx=x-root.position.x,dz=z-root.position.z,turn=yaw-root.rotation.y
    const c=Math.cos(yaw),s=Math.sin(yaw)
    travel.dx=(c*dx-s*dz)/root.scale.x
    travel.dz=(s*dx+c*dz)/root.scale.z
    travel.dyaw=Math.atan2(Math.sin(turn),Math.cos(turn))
  }
  root.position.set(x,y,z)
  root.rotation.y=yaw
  return travel || undefined
}
