import * as THREE from 'three'
import { BALL_HOME,BALL_RADIUS } from './petStageBall'
import { contactMap,seededRandom } from './petStageTextures'

function rubber() {
  const canvas=document.createElement('canvas')
  canvas.width=256;canvas.height=128
  const ctx=canvas.getContext('2d'),random=seededRandom(5010)
  ctx.fillStyle='#c95132';ctx.fillRect(0,0,256,128)
  for(let i=0;i<7200;i++) {
    ctx.fillStyle=i%2?'#fbd38d35':'#76281e38'
    ctx.fillRect(random()*256,random()*128,random()*2+0.3,random()+0.5)
  }
  for(const offset of [-1,1]) {
    ctx.beginPath()
    for(let x=0;x<=256;x+=2) {
      const y=64+offset*(23+13*Math.cos(x*Math.PI/64))
      if(x===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)
    }
    ctx.strokeStyle='#813c25';ctx.lineWidth=5.2;ctx.stroke()
    ctx.strokeStyle='#ffe2a3';ctx.lineWidth=3.6;ctx.stroke()
  }
  const tex=new THREE.CanvasTexture(canvas)
  tex.colorSpace=THREE.SRGBColorSpace
  return tex
}

// Keep a sole sample in bone space. A vertex weighted entirely to one bone
// follows that transform exactly, even as the rig grows.
function rabbitSoles(rig) {
  const mesh=rig?.children.find(child=>child.isSkinnedMesh && child.material.bumpMap)
  if(!mesh) return []
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes
  const feet=new Map()
  mesh.skeleton.bones.forEach((bone,i)=>{
    if(bone.name.startsWith('pe.')) feet.set(i,{bone,local:new THREE.Vector3(),height:Infinity,
      world:new THREE.Vector3(),anchor:new THREE.Vector3(),planted:false})
  })
  for(let i=0;i<position.count;i++) {
    const foot=feet.get(skinIndex.getX(i))
    if(foot && skinWeight.getX(i)===1 && position.getY(i)<foot.height) {
      foot.height=position.getY(i)
      foot.local.fromBufferAttribute(position,i)
    }
  }
  const samples=[]
  for(const [i,foot] of feet) {
    if(!Number.isFinite(foot.height)) continue
    foot.local.applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[i])
    samples.push(foot)
  }
  return samples
}

function rabbitPush(model) {
  const offset=new THREE.Vector3(), next=new THREE.Vector3(), previous=new THREE.Vector3()
  const lastDrawn=new THREE.Vector3(), forward=new THREE.Vector3(), rollOffset=new THREE.Vector3()
  let rig,feet=[],active=false
  return (game,actor,reduced,dt)=>{
    const body=game.body
    if(game.phase!=='return' || reduced) {
      active=false
      return rollOffset.set(0,0,0)
    }
    if(rig!==model.root.children[0]) {
      rig=model.root.children[0]
      feet=rabbitSoles(rig)
      active=false
    }
    if(!active) {
      for(const foot of feet) foot.planted=false
      previous.copy(actor.position)
      offset.set(0,0,0)
      rollOffset.set(0,0,0)
      active=true
    }
    if(dt>0 && feet.length) {
      lastDrawn.copy(previous).add(offset)
      forward.subVectors(actor.position,previous)
      const speed=forward.length()/dt
      forward.normalize()
      let count=0,landing=false
      next.set(0,0,0)
      for(const foot of feet) {
        foot.bone.localToWorld(foot.world.copy(foot.local))
        const inStance=foot.world.y<=(foot.planted?0.022:0.013)
        if(inStance && foot.planted) {
          next.x+=foot.anchor.x-foot.world.x
          next.z+=foot.anchor.z-foot.world.z
          count++
        }
        foot.landing=inStance && !foot.planted
        landing ||= foot.landing
        foot.planted=inStance
      }
      if(count) offset.copy(next.multiplyScalar(1/count))
      else if(!landing) {
        // Travel on the airborne beat and arrive slightly ahead of the
        // simulated body, leaving room for the entire following stance.
        next.subVectors(actor.position,previous).multiplyScalar(0.15/dt)
        offset.lerp(next,1-Math.exp(-16*dt))
      }
      // Only borrow as much distance as is left before the scoring circle.
      const room=Math.max(0,Math.hypot(game.ball.x-BALL_HOME.x,game.ball.z-BALL_HOME.z)-0.15)
      offset.clampLength(0,Math.min(0.21,room))
      // The hocks fold slightly back before takeoff. The free ball keeps
      // its forward momentum between nose pushes.
      next.copy(actor.position).add(offset).sub(lastDrawn)
      const along=next.dot(forward)
      const recoil=-speed*0.65*dt
      if(along<recoil) next.addScaledVector(forward,recoil-along)
      next.clampLength(0,Math.max(0.75,speed*2.65)*dt)
      offset.copy(lastDrawn).add(next).sub(actor.position)
      for(const foot of feet) {
        if(foot.landing) foot.anchor.copy(foot.world).add(offset)
      }
      rollOffset.lerp(next.copy(offset).multiplyScalar(0.66),1-Math.exp(-14*dt))
      rollOffset.clampLength(0,room*0.55)
    }
    previous.set(body.x,body.y,body.z)
    actor.position.add(offset)
    return rollOffset
  }
}

export function makeFetchView(scene,model,actor) {
  const root=new THREE.Group()
  scene.add(root)
  const map=rubber(),contact=contactMap()
  const ball=new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS,28,20),
    new THREE.MeshStandardMaterial({map,bumpMap:map,bumpScale:0.002,roughness:0.79}))
  ball.castShadow=ball.receiveShadow=true
  root.add(ball)
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(1,1),
    new THREE.MeshBasicMaterial({map:contact,transparent:true,depthWrite:false}))
  shadow.rotation.x=-Math.PI/2
  root.add(shadow)
  const chalk=new THREE.Mesh(new THREE.RingGeometry(0.20,0.213,44),
    new THREE.MeshBasicMaterial({color:'#fce2b1',transparent:true,opacity:0.56,depthWrite:false}))
  chalk.rotation.x=-Math.PI/2
  chalk.position.set(BALL_HOME.x,0.011,BALL_HOME.z)
  root.add(chalk)
  const aim=chalk.clone()
  aim.visible=false;root.add(aim)
  const saved=[], target=new THREE.Vector3(), attachment=new THREE.Vector3()
  const posed=new WeakMap()
  const clamp=THREE.MathUtils.clamp
  function preserve(bone) {
    let snapshot=posed.get(bone)
    if(!snapshot) {
      snapshot=[bone,new THREE.Vector3(),new THREE.Quaternion()]
      posed.set(bone,snapshot)
    }
    snapshot[1].copy(bone.position);snapshot[2].copy(bone.quaternion)
    saved.push(snapshot)
  }
  const pivot=new THREE.Vector3(),tip=new THREE.Vector3(),desired=new THREE.Vector3()
  const from=new THREE.Vector3(),to=new THREE.Vector3()
  const rotation=new THREE.Quaternion(),deltaRotation=new THREE.Quaternion()
  function pointBone(bone,end,destination,weight) {
    bone.getWorldPosition(pivot);end.getWorldPosition(tip)
    // Duas rotações, do ombro e do cotovelo, preservam os comprimentos dos ossos.
    bone.parent.getWorldQuaternion(rotation).invert()
    from.subVectors(tip,pivot).normalize().applyQuaternion(rotation)
    to.subVectors(destination,pivot).normalize().applyQuaternion(rotation)
    deltaRotation.setFromUnitVectors(from,to)
    rotation.identity().slerp(deltaRotation,weight)
    bone.quaternion.premultiply(rotation)
  }
  function reachWithPaw(foot,weight,point) {
    const elbow=foot.parent, shoulder=elbow.parent
    preserve(shoulder);preserve(elbow)
    desired.copy(point)
    // Tocar a superfície próxima da bola, antes que ela ganhe velocidade.
    desired.x-=Math.sin(actor.rotation.y)*BALL_RADIUS*.74
    desired.z-=Math.cos(actor.rotation.y)*BALL_RADIUS*.74
    desired.y+=BALL_RADIUS*.22
    for(let i=0;i<3;i++) {
      pointBone(elbow,foot,desired,weight*.67)
      pointBone(shoulder,foot,desired,weight*.55)
    }
  }
  function resetPose() {
    for(const [bone,pos,rot] of saved) {bone.position.copy(pos);bone.quaternion.copy(rot)}
    saved.length=0
  }
  let pushHop
  function paint(game,reduced,rabbit,dt) {
    root.visible=true
    const b=game.ball,p=game.body,mode=game.profile.mode
    target.set(b.x,b.y,b.z)
    // The rolling ball inherits part of each push. The game owns its clock,
    // path and returns, including the instant it arrives at the ring.
    let hopOffset
    if(rabbit) {
      pushHop??=rabbitPush(model)
      hopOffset=pushHop(game,actor,reduced,dt)
      target.add(hopOffset)
    }
    const head=model.root.getObjectByName('cabeca')
    const jaw=model.root.getObjectByName('mandibula')
    const nose=model.root.getObjectByName('nariz')
    const foot=model.root.getObjectByName('pe.dianteira.'+(mode==='bat'?game.pawSide:1))
    if(head) {
      preserve(head)
      const dx=b.x-p.x,dz=b.z-p.z
      const yaw=Math.atan2(dx,dz)-p.yaw
      head.rotation.y+=clamp(Math.atan2(Math.sin(yaw),Math.cos(yaw)),-0.54,0.54)*0.74
      head.getWorldPosition(attachment)
      const pitch=Math.atan2(attachment.y-b.y,Math.max(0.22,Math.hypot(dx,dz)))
      const lookWeight=game.carried || p.action==='cheirar' ? 0.25 : 0.66
      head.rotation.x+=clamp(pitch,-0.35,0.68)*lookWeight
      const rabbitReturning=rabbit && !reduced && game.phase==='return'
      if(rabbitReturning) head.rotation.x+=0.24*Math.min(1,game.phaseTime*7)
      if(game.phase==='touch' || (mode==='push' && game.phase==='return')) {
        const weight=game.phase==='touch'?Math.min(1,game.phaseTime*6):rabbitReturning?0.95:0.85
        if(mode!=='bat' && mode!=='glide' && (nose || jaw)) {
          // A mandíbula gira na base. Contato com seu pivô enterraria o
          // focinho comprido da capivara; usamos a ponta em espaço local.
          if(nose) nose.localToWorld(tip.set(0,0,0.018))
          else jaw.localToWorld(tip.set(0,mode==='push'?0.028:0,mode==='push'?0.18:0.14))
          desired.copy(target)
          desired.x-=Math.sin(p.yaw)*BALL_RADIUS*.78
          desired.z-=Math.cos(p.yaw)*BALL_RADIUS*.78
          desired.y+=BALL_RADIUS*.51
          const near=head.parent.worldToLocal(desired)
          near.sub(head.parent.worldToLocal(tip)).clampLength(0,rabbitReturning?0.145:0.11)
          head.position.addScaledVector(near,weight)
        }
      }
    }
    if(foot && (mode==='bat' || mode==='glide') && game.phase==='touch') {
      reachWithPaw(foot,reduced?1:clamp(game.phaseTime/0.21,0,1),target)
    }
    if(jaw && game.carried) {
      // Garra do dragão, bico do pássaro ou mandíbula do cão acompanham o rig vivo.
      const anchor=mode==='glide' && foot?foot:jaw
      anchor.localToWorld(attachment.set(0,-0.015,mode==='glide'?0.035:mode==='fly'?0.17:0.145))
      target.lerp(attachment,Math.min(1,game.phaseTime*4))
    }
    ball.position.copy(target)
    ball.rotation.set(reduced?0:b.rollX,0,reduced?0:b.rollZ)
    if(hopOffset) {
      ball.rotation.x+=hopOffset.z/BALL_RADIUS
      ball.rotation.z-=hopOffset.x/BALL_RADIUS
    }
    shadow.position.set(target.x,0.009,target.z)
    shadow.scale.setScalar(0.37+target.y*0.21)
    shadow.material.opacity=clamp(1.05-target.y,0.20,0.94)
    aim.visible=!!game.aim
    if(game.aim) aim.position.set(game.aim.x,0.012,game.aim.z)
  }
  return {root,paint,resetPose,dispose(){
    resetPose();root.removeFromParent()
    for(const m of [ball,shadow,chalk]){m.geometry.dispose();m.material.dispose()}
    map.dispose();contact.dispose()
  }}
}
