import * as THREE from 'three'
import {skullWidthAt,socketChart} from './anatomy.js'
import {atlasUV} from './coat.js'
import {color,mix,smooth} from './surface.js'
import {eyeShape} from './optics.js'

export function makeEyes(s,spec,p,rig,surface) {
  const [,h,z,r,yaw]=spec.eye
  const [upper,lower,slope]=eyeShape[s]
  const centerY=spec.head[1]+h*spec.size[1],centerZ=spec.head[2]+z*spec.size[2]
  const width=skullWidthAt(s,spec,centerY,centerZ)
  const white=color('#ffffff'), margin=mix(p.leather,p.black,.43)
  const mammal=!['passaro','dragao'].includes(s)
  rig.blink=surface.blink
  rig.gaze=surface.gaze
  const profiles=new Map()
  for(const side of [-1,1]) {
    const front=new THREE.Vector3(side*Math.sin(yaw),0,Math.cos(yaw))
    const across=new THREE.Vector3(side*Math.cos(yaw),0,-Math.sin(yaw))
    const center=new THREE.Vector3(side*width,centerY,centerZ)
    const eye=surface.joint('olho.'+side,rig.head,center.toArray())
    const globe=surface.brush(eye,[0,0,0],[1,1,1],0)
    const lids=surface.brush(rig.head,[0,0,0],[1,1,1],0)

    function project(u,v,lift) {
      const point=center.clone().addScaledVector(across,u*r)
      point.y+=v*r
      let profile=profiles.get(u)
      if(!profile) {
        profile=new Float32Array(13)
        for(let j=0;j<profile.length;j++){
          const py=center.y+r*(j/4-1.5)
          let lo=-r*2.5,hi=r*2.5
          for(let k=0;k<12;k++){
            const d=(lo+hi)*.5
            if(side*(point.x+front.x*d)>skullWidthAt(s,spec,py,point.z+front.z*d))hi=d;else lo=d
          }
          profile[j]=(lo+hi)*.5
        }
        profiles.set(u,profile)
      }
      const sample=THREE.MathUtils.clamp((v+1.5)*4,0,12),i=Math.min(11,Math.floor(sample))
      return point.addScaledVector(front,THREE.MathUtils.lerp(profile[i],profile[i+1],sample-i)+lift)
    }
    const arch=u=>Math.max(0,1-u*u)**(mammal?.72:.54)
    const seam=u=>slope*u-.08*arch(u)
    const edge=(u,sign)=>slope*u+arch(u)*(sign>0?upper*(1-.14*u):-lower*(1+.11*u))
    const dome=(u,v)=>.00055+r*.23*Math.max(0,1-u*u-1.54*(v-slope*u)**2)
    const columns=surface.sceneDetail?18:22
    globe.patch(columns,surface.sceneDetail?6:8,(x,y)=>{
      const u=x*2-1,v=THREE.MathUtils.lerp(edge(u,-1),edge(u,1),y)
      const tint=white.clone().multiplyScalar(.94+.06*Math.sin(y*Math.PI)-.14*smooth(.63,1,y))
      return {point:project(u,v,dome(u,v)),tint,uv:[.5+side*u/2.2,.5+v/2.2]}
    },{shiny:true,flip:side<0})
    if(mammal) {
      globe.patch(6,2,(x,y)=>{
        const u=-1.10+.25*x,v=seam(u)-.012+(y-.5)*.135*Math.sin(x*Math.PI)
        return {point:project(u,v,dome(u,v)+.00031),tint:mix(p.leather,p.rose,.34+.14*y),uv:[.001,.001]}
      },{shiny:true,flip:side<0})
    }
    for(const sign of [-1,1]) {
      const upperLid=sign===1
      const outer=mix(p.base,p.shadow,upperLid?.14:.07)
      function position(x,t,closed) {
        const u=(2*x-1)*1.045,curve=arch(u)
        const open=edge(u,sign)
        const span=(upperLid?.57:.34)*(.39+.61*curve)
        const shut=seam(u)-sign*.022*curve
        const v=open+sign*t*span+(shut-open)*closed*(1-t)
        // The free margin rolls on the cornea. The fold stays in the socket.
        const lip=(upperLid?.00113:.00092)*(1-t)+.0012*Math.sin(t*Math.PI)
        const seat=smooth(.005,span,sign*(v-open))
        const lift=(dome(u,v)+lip)*(1-seat)-.0013*seat
        return project(u,v,lift)
      }
      const rows=surface.sceneDetail?4:6
      lids.patch(columns,rows,(x,t)=>({
        point:position(x,t,0),
        uv:atlasUV(s==='passaro'?0:1,...socketChart(s,spec,position(x,t,.74))),
        tint:mix(margin,outer,smooth(0,upperLid?.31:.39,t)),
        furMask:0,
      }),{flip:side*sign<0,closure:position})
    }
  }
}
