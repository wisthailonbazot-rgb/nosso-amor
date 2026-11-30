import { MathUtils, Vector3 } from 'three'

// The garden's walking limits use the wide lens even while the portrait tracks a face.
export function makeStageCamera(camera,actor,model,height) {
  const wide=new Vector3(),wideAim=new Vector3()
  const face=new Vector3(),otherEye=new Vector3(),portrait=new Vector3(),portraitAim=new Vector3()
  const aim=new Vector3(), target=new Vector3()
  const halfFov=Math.tan(MathUtils.degToRad(camera.fov/2))
  const initialScale=model.root.children[0]?.scale.y || 1
  let lastRig,left,right,head,angle=0,blend=0

  function layout(aspect,playing) {
    camera.aspect=aspect
    wide.z=MathUtils.clamp(4.3+Math.max(0,1.1-aspect)*1.35,4.3,5.45)+(playing?1.07:0)
    wide.y=playing?1.59:1.25
    wideAim.set(wide.x,playing?0.53:0.68,0.02)
    camera.updateProjectionMatrix()
    if(!blend) {
      camera.position.copy(wide)
      camera.lookAt(wideAim)
      camera.updateMatrixWorld()
    }
  }
  function track(close,reduced,dt,species) {
    const space=(wide.z-actor.position.z)*halfFov*camera.aspect
    const margin=Math.max(0.09,space-0.90)
    const x=Math.sign(actor.position.x)*Math.max(0,Math.abs(actor.position.x)-margin)
    wide.x=reduced?x:MathUtils.damp(wide.x,x,6,dt)
    wideAim.x=wide.x
    const wasWide=blend===0
    blend=reduced?Number(close):MathUtils.clamp(blend+(close?1:-1)*dt/0.66,0,1)
    if(blend===0) {
      camera.position.copy(wide)
      if(!wasWide) camera.lookAt(wideAim)
      return false
    }

    const rig=model.root.children[0]
    if(rig!==lastRig) {
      lastRig=rig
      left=rig?.getObjectByName('olho.-1')
      right=rig?.getObjectByName('olho.1')
      head=rig?.getObjectByName('cabeca')
    }
    const bodyHeight=height*actor.scale.y*(rig?.scale.y || initialScale)/initialScale
    let width=bodyHeight*0.36
    if(left && right) {
      left.getWorldPosition(face)
      right.getWorldPosition(otherEye)
      width=face.distanceTo(otherEye)
      face.lerp(otherEye,0.5)
    } else if(head) head.getWorldPosition(face)
    else {
      face.copy(actor.position)
      face.y+=bodyHeight*0.75
    }

    const span=Math.max(width*2.65/Math.min(1.45,camera.aspect),bodyHeight*0.87)
    const side=species==='passaro'?0.72:0.36
    const yaw=actor.rotation.y+side
    const diff=yaw-angle
    const smoothing=reduced || wasWide?1:1-Math.exp(-dt*6)
    angle+=Math.atan2(Math.sin(diff),Math.cos(diff))*smoothing
    target.copy(face)
    target.y-=span*0.10
    portraitAim.lerp(target,smoothing)
    const distance=span/(2*halfFov)
    target.set(face.x+Math.sin(angle)*distance,face.y+span*0.07,face.z+Math.cos(angle)*distance)
    portrait.lerp(target,smoothing)
    const t=blend*blend*(3-2*blend)
    camera.position.copy(portrait)
    if(t<1) {
      // Keep a clear path around the subject when it happens to be facing away.
      const wx=wide.x-portraitAim.x,wz=wide.z-portraitAim.z
      const px=portrait.x-portraitAim.x,pz=portrait.z-portraitAim.z
      const start=Math.atan2(wx,wz),arc=Math.atan2(px,pz)-start
      const heading=start+t*Math.atan2(Math.sin(arc),Math.cos(arc))
      const radius=MathUtils.lerp(Math.hypot(wx,wz),Math.hypot(px,pz),t)
      camera.position.set(portraitAim.x+Math.sin(heading)*radius,
        MathUtils.lerp(wide.y,portrait.y,t),portraitAim.z+Math.cos(heading)*radius)
    }
    camera.lookAt(aim.lerpVectors(wideAim,portraitAim,t))
    return blend<1
  }
  return {wide,layout,track}
}
