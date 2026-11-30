import { CITY_PLACES, cityPath } from '../render/cityMap.js'

const places=new Map(CITY_PLACES.map(p=>[p.code,p]))
const routes=new Map()
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))

export function sampleWalk(run,nowMs=Date.now(),lagMs=0) {
  const progress=run?.progress
  const leg=progress?.leg
  const place=places.get(progress?.at) || places.get('casa')
  if(!leg || !places.has(leg.to) || !places.has(leg.from)) {
    const x=place.door[0]+.5,z=place.door[1]+.5
    const yaw=Math.atan2(place.x+place.w/2-x,place.y+place.d/2-z)
    return {x,z,yaw,moving:false,place:place.code,progress:1}
  }
  const key=leg.from+'/'+leg.to
  let path=routes.get(key)
  if(!path){
    path=cityPath(places.get(leg.from).door,places.get(leg.to).door)
    routes.set(key,path)
  }
  const start=Date.parse(leg.departed_at),end=Date.parse(leg.arrives_at)
  const fraction=clamp((nowMs+(run.serverOffsetMs || 0)-lagMs-start)/Math.max(1,end-start),0,1)
  if(path.length<2)return {x:path[0][0]+.5,z:path[0][1]+.5,yaw:0,moving:false,place:leg.to,progress:1}
  const distance=fraction*(path.length-1)
  const index=Math.min(path.length-2,Math.floor(distance)),step=distance-index
  const [ax,az]=path[index],[bx,bz]=path[index+1]
  const dx=bx-ax,dz=bz-az
  let yaw=Math.atan2(dx,dz)
  // Round the animal's shoulders into a turn without cutting through the
  // adjacent building. Its center always stays on the legal street segment.
  if(step>.7 && path[index+2]){
    const [cx,cz]=path[index+2]
    const next=Math.atan2(cx-bx,cz-bz)
    yaw+=Math.atan2(Math.sin(next-yaw),Math.cos(next-yaw))*(step-.7)/.6
  } else if(step<.3 && index>0){
    const [px,pz]=path[index-1],prev=Math.atan2(ax-px,az-pz)
    yaw+=Math.atan2(Math.sin(prev-yaw),Math.cos(prev-yaw))*(.3-step)/.6
  }
  return {x:ax+.5+dx*step,z:az+.5+dz*step,yaw,moving:fraction<1,place:leg.to,progress:fraction}
}
