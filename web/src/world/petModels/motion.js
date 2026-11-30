import {Matrix4,Quaternion,Vector3} from 'three'
import {lowestJaw} from './anatomy.js'
import { criarAnimacaoPet } from '../../render/petAnimation.js'
import { clipeDe, planoDe } from '../../render/petRig.js'

const aliases = {
  caminhar:'andar', walking:'andar', correndo:'correr', running:'correr', sleeping:'dormir',
  alimentar:'comer', feed:'comer', eating:'comer', brincar:'brincar', playing:'brincar',
  explorar:'cheirar', explore:'cheirar', sniff:'cheirar', sniffing:'cheirar',
  pet:'carinho', cuddle:'carinho', afagar:'carinho', acariciar:'carinho',
  brush:'escovar', brushing:'escovar', bathe:'banho', bathing:'banho', lavar:'banho',
  call:'chamar', follow:'andar', descansar:'deitar',
}
const clamp = (n,a,b)=>Math.max(a,Math.min(b,n))

function solveLeg(leg,spine,targetY,targetZ) {
  // Inverse transform the foot target into the pitched trunk. The sole can
  // stay level and planted during a breath, crouch or a turn of the head.
  const theta=spine.rotation.x, cos=Math.cos(theta), sin=Math.sin(theta)
  const anklePitch=leg.hock?clamp((targetZ-leg.ankle[2])*2.1,-.31,.31):0
  const ry=leg.lowerEnd[1]-leg.ankle[1], rz=leg.lowerEnd[2]-leg.ankle[2]
  const y=targetY+Math.cos(anklePitch)*ry-Math.sin(anklePitch)*rz-spine.position.y
  const z=targetZ+Math.sin(anklePitch)*ry+Math.cos(anklePitch)*rz-spine.position.z
  const dy=cos*y+sin*z-leg.girdle.position.y
  const dz=-sin*y+cos*z-leg.girdle.position.z
  const d=clamp(Math.hypot(dy,dz),Math.abs(leg.a-leg.b)+1e-5,leg.a+leg.b-1e-5)
  const direction=Math.atan2(dz,-dy)
  const a=direction+leg.bend*Math.acos(clamp((leg.a**2+d**2-leg.b**2)/(2*leg.a*d),-1,1))
  const b=direction-leg.bend*Math.acos(clamp((leg.b**2+d**2-leg.a**2)/(2*leg.b*d),-1,1))
  leg.upper.rotation.x=leg.alpha-a
  leg.lower.rotation.x=leg.beta-b-leg.upper.rotation.x
  const shank=theta+leg.upper.rotation.x+leg.lower.rotation.x
  if (leg.hock) leg.hock.rotation.x=anklePitch-shank
  leg.foot.rotation.x=leg.hock?-anklePitch:-shank
}

// The resting tail descends from the sacrum, bends around the outside thigh,
// and comes forward alongside the animal. Each segment keeps its own length.
function restingTail(rig,species) {
  const curl=[[.37,-.82,-.44],[.75,-.61,-.27],[.91,-.36,.17],[.66,-.23,.72],
    [.27,-.17,.94],[-.15,-.09,.98],[-.38,.05,.92],[-.47,.13,.87]]
  const parent=new Quaternion(), inverse=new Quaternion(), target=new Quaternion()
  const desired=new Vector3(), rest=new Vector3(), origin=new Vector3()
  return weight=>{
    if(weight<.001 || rig.tail.length<2) return
    parent.copy(rig.spine.quaternion)
    origin.copy(rig.tail[0].position).applyQuaternion(parent).add(rig.spine.position)
    let scale=1
    for(let i=0;i<rig.tail.length-1;i++) {
      const bone=rig.tail[i],offset=rig.tail[i+1].position
      scale*=bone.scale.x
      const length=offset.length()*scale
      desired.fromArray(curl[Math.min(i,curl.length-1)]).normalize()
      const clearance=species==='dragao'?.028+.062*(1-i/rig.tail.length):.028
      const minY=clamp((clearance-origin.y)/length,-1,.94)
      if(desired.y<minY) {
        const factor=Math.sqrt(1-minY*minY)/Math.hypot(desired.x,desired.z)
        desired.set(desired.x*factor,minY,desired.z*factor)
      }
      desired.applyQuaternion(inverse.copy(parent).invert())
      target.setFromUnitVectors(rest.copy(offset).normalize(),desired)
      bone.quaternion.slerp(target,weight)
      parent.multiply(bone.quaternion)
      origin.add(rest.copy(offset).multiplyScalar(scale).applyQuaternion(parent))
    }
  }
}

export function motion(s,spec,rig) {
  const plan=planoDe(s,1)
  const engine=criarAnimacaoPet()
  const bird=s==='passaro', dog=s==='cachorro', rabbit=s==='coelho'
  const baseY=rig.spine.position.y
  const headY=rig.head.position.y,headZ=rig.head.position.z
  const amplitude=spec.hip[1]/plan.pernaA
  const weights={sniff:0,rub:0,wash:0,sleep:0,feed:0,roll:0}
  const headFrame=new Matrix4()
  const jawFrame=new Matrix4()
  const curlTail=restingTail(rig,s)
  let aimYaw=0,aimPitch=0
  let previousTime
  return function animate(pet,action,time,delta,reduced,growth,attention) {
    const requested=(typeof action==='string'?action:action?.name || action?.type || action?.action)
      || pet.action || (pet.sick?'doente':pet.mood==='triste'?'triste':'parado')
    const name=aliases[requested] || requested
    const clip=clipeDe(name==='cheirar'||name==='carinho'?'parado':name,plan)
    const q=engine.amostrar(clip,plan,time*1000,pet,reduced)
    const dt=clamp(delta ?? (previousTime===undefined?0:time-previousTime),0,.25)
    const blend=reduced || previousTime===undefined || time<previousTime ? 1 : -Math.expm1(-12*dt)
    previousTime=time
    function fade(key,active) { weights[key]+=((active?1:0)-weights[key])*blend; return weights[key] }
    const sniff=fade('sniff',name==='cheirar'),rub=fade('rub',name==='carinho')
    const wash=fade('wash',clip==='banho'), sleep=fade('sleep',clip==='dormir')
    const feed=fade('feed',['comer','roer','beber'].includes(clip)),roll=fade('roll',clip==='rolar')
    const seed=typeof pet.id==='number'?pet.id*.71:.43
    const t=reduced?.72:time+seed
    const breath=Math.sin(t*(bird?4.6:rabbit?3.6:2.3))
    const sway=Math.sin(t*2.8)
    // Lower the young animal's shoulder line while keeping its feet on Y=0.
    const juvenile=1-growth
    const lowLimit=s==='capivara'?.083:rabbit?.052:bird?.092:.13
    const drop=Math.max(-lowLimit,-q.corpoY*amplitude*.70)
    const forage=feed*(1-q.sentado)*clamp(q.cabecaY/plan.pernaA,0,1)
    const sitLean=(dog||s==='gato')?.24:.075
    const pitch=clamp(-q.corpoAng*.70-q.sentado*sitLean+sniff*.27+forage*.33,-.52,.38)
    rig.spine.position.y=baseY+drop-.025*juvenile+.0033*breath-.042*sniff-.022*forage
    const rock=roll*Math.sin(t*3.14)*(dog||s==='gato'?.90:bird?.32:.61)
    rig.spine.rotation.z=rock
    const cp=Math.cos(pitch), sp=Math.sin(pitch)
    for(const [z,y,w,h] of spec.body) {
      const belly=cp*(Math.cos(rock)*(y-baseY)-Math.hypot(w*Math.sin(rock),h*Math.cos(rock)))-sp*z
      rig.spine.position.y=Math.max(rig.spine.position.y,.005-belly)
    }
    rig.spine.position.y+=roll*(.012+.032*Math.abs(rock))
    rig.ribs.scale.set(1+.018*breath,1+.012*breath,1)
    rig.loin.rotation.x=(q.corpoEsticar-1)*.41
    rig.spine.position.z=q.corpoX*amplitude*.30
    rig.spine.rotation.x=pitch
    rig.head.scale.set(1+juvenile*.12,1+juvenile*.10,1-juvenile*(dog?.09:.04))
    rig.head.position.y=headY-clamp(q.cabecaY*amplitude*.43,-.037,.095)-sniff*.073+.008*rub+Math.abs(rock)*.052
    rig.head.position.z=headZ+q.cabecaX*amplitude*.32+.018*sniff-.009*sleep
    rig.head.rotation.x=(bird?.047*Math.sin(t*3.2):rabbit?.014*Math.sin(t*8):0)+q.cabecaAng-pitch*.43+sniff*(.53+.05*Math.sin(t*8))-rub*.31+feed*.13
    const glance=(.085*Math.sin(t*.81)+.068*Math.sin(t*1.43))*(1-sleep)
    rig.head.rotation.y=glance+sniff*.38*Math.sin(t*2.8)+rub*(.25+.14*sway)+sleep*(bird?1.32:s==='capivara'?.28:s==='dragao'?.87:.65)+wash*.37*Math.sin(t*26)
    rig.head.rotation.z=(bird?.075:dog?.048:.025)*Math.sin(t*1.53)*(1-sleep)+rub*(.24+.09*sway)+sleep*.15-rock*.27
    let desiredYaw=0,desiredPitch=0
    if(attention.weight>0) {
      const scale=.78+.22*growth
      const x=attention.x/scale,y=attention.y/scale-rig.spine.position.y-headY,z=attention.z/scale-rig.spine.position.z-headZ
      const distance=Math.hypot(x,z)
      // Rear targets fade out across the shoulder, avoiding an abrupt turn at pi.
      const facing=clamp((z/(distance || 1)+.52)/.76,0,1)
      const weight=attention.weight*facing*(1-sleep)*(1-feed)*(1-roll)*(1-sniff)*(1-.86*wash)*(1-.65*rub)
      desiredYaw=clamp(Math.atan2(x,z),-.68,.68)*weight
      desiredPitch=clamp(Math.atan2(y,distance),-.42,.45)*weight
    }
    const follow=reduced?1:-Math.expm1(-7*dt)
    aimYaw+=(desiredYaw-aimYaw)*follow
    aimPitch+=(desiredPitch-aimPitch)*follow
    rig.head.rotation.y+=aimYaw*(bird?.70:.48)
    rig.head.rotation.x-=aimPitch*(bird?.52:.38)
    rig.jaw.rotation.x=feed*((bird?.12:.074)+(bird?.10:.065)*Math.sin(t*(rabbit?17:bird?9:11)))+(q.boca==='aberta'?(dog?.12:bird?.055:.042):0)

    if (rig.snout) {
      const twitch=(rabbit?.0032:.0008)*(1-sleep)+sniff*.0018
      rig.snout.position.y=rig.snout.userData.bind.y-spec.head[1]+twitch*Math.sin(t*(rabbit?15:8))
    }
    for(const [i,bone] of (rig.whiskers || []).entries()) {
      const side=i===0?-1:1
      bone.rotation.z=side*(sniff*.35+rub*.07+.017*Math.sin(t*4+i))
      bone.rotation.y=side*(-sniff*.22+wash*.30+sleep*.23)
    }
    rig.spine.updateMatrix()
    rig.head.updateMatrix()
    headFrame.multiplyMatrices(rig.spine.matrix,rig.head.matrix)
    let muzzleMin=lowestJaw(s,spec,headFrame)
    if(rig.jaw.userData.floorSections) {
      rig.jaw.updateMatrix()
      const m=jawFrame.multiplyMatrices(headFrame,rig.jaw.matrix).elements
      for(const [y,z,w,h] of rig.jaw.userData.floorSections) {
        muzzleMin=Math.min(muzzleMin,m[13]+m[5]*y+m[9]*z-Math.hypot(m[1]*w,m[5]*h))
      }
    }
    rig.head.position.y+=Math.max(0,.014-muzzleMin)/cp
    const blinkTime=(t%4.13)-3.72
    const blink=clamp(Math.abs(blinkTime)/(blinkTime<0?.075:.115),0,1)
    const opening=clamp(Math.min(q.olhos,blink)*(1-.67*rub),0,1)
    rig.blink(1-opening)
    rig.gaze.set((.012*Math.sin(t*1.54)*(1-sleep)+aimYaw*.144)*opening,
      (.004*Math.sin(t*1.17)*(1-sleep)+aimPitch*.141)*opening)
    for (const [i,ear] of rig.ears.entries()) {
      const side=i===0?-1:1
      const twitch=Math.max(0,1-Math.abs(((t+i*.78)%3.15)-1.84)/.15)
      ear.scale.y=1-juvenile*(rabbit?.18:s==='dragao'?.22:.04)
      ear.rotation.x=-(rabbit?1.13:.12)*sleep+q.orelhaAng*(dog?.77:.61)+i*(rabbit?-.17:.018)-sniff*.14+rub*.28+wash*.17*Math.sin(t*22-i*.65)
      ear.rotation.z=side*(.036*breath+.16*twitch+.16*sleep+.12*rub)
      ear.rotation.y=side*(.13*Math.sin(t*1.42+i*1.07)+.16*sniff)+aimYaw*(dog?.13:.28)
    }
    for (const [i,bone] of rig.tail.entries()) {
      const swing=dog?.19:s==='dragao'?.095:.12
      bone.scale.setScalar(1-juvenile*(i===0?.05:.019))
      bone.rotation.y=swing*(.24+q.caudaAmp)*Math.sin(q.caudaOnda-i*.57)+rub*.13*sway+.023*Math.sin(t*1.62-i*.74)
      bone.rotation.x=(i===0?-.23:-.055)*q.caudaAng+.022*Math.cos(t*2-i*.38)
      if (s==='gato') {
        bone.rotation.x-=(i===0?.41:.055)*q.sentado
        bone.rotation.y+=q.sentado*(i===0?.40:.17)
      }
      if(i===0) bone.rotation.x+=-pitch*.93+(q.deitado+q.sentado)*(s==='dragao'?.63:.16)
      bone.rotation.z=sleep*(s==='gato'?.15:.04)
    }
    if(s==='gato'||dog||s==='dragao') curlTail(clamp(q.deitado+q.sentado*(s==='gato'?.96:.72),0,1))
    for (const {side,wing,wrist} of rig.wings) {
      const open=q.asaAbrir+wash*.19+rub*.07
      wing.rotation.y=-side*open*(bird?1.16:.47)
      wing.rotation.z=side*(q.asaAng*.78+open*.16+.025*breath)
      if (wrist) wrist.rotation.z=side*(open*.29-q.asaAng*.21)
    }

    for (const [i,leg] of rig.legs.entries()) {
      const foot=q.pes[i]
      const lie=q.deitado, sit=q.sentado
      const tuck=leg.fore ? 0 : sit
      const floorY=leg.ankle[1]
      const reachZ=foot.x*amplitude*.91*(1-lie)
      const lift=Math.max(0,-foot.y*amplitude)*(1-lie)*(1-tuck)+roll*.095
      const targetY=floorY+Math.max(0,lift)+q.voo*Math.max(0,drop-.05)
      const spread=lie*(leg.fore?(dog?.096:s==='gato'?.028:.061):.052)+tuck*(rabbit?.095:.125)
      leg.girdle.position.z=leg.hip[2]+reachZ*(leg.fore?.24:.13)
      leg.girdle.position.y=leg.hip[1]-baseY+Math.min(.012,lift*.12)
      solveLeg(leg,rig.spine,targetY,leg.ankle[2]+reachZ+spread)
      leg.foot.rotation.x+=Math.min(.17,Math.max(0,lift)*1.4)*clamp(-reachZ*13,-1,1)
    }
  }
}
