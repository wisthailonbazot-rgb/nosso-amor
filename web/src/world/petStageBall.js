// Metros e segundos, +Z em direção à pessoa. Os dois renderizadores
// avançam a mesma partida, inclusive depois de uma perda de contexto.
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v))
const angle=(a)=>Math.atan2(Math.sin(a),Math.cos(a))
const friction=1.42
export const BALL_RADIUS=0.115
export const BALL_HOME={x:0,z:1.12}
const profiles={
  gato:{mode:'bat',reach:0.46,speed:1.64,contact:'Dá uma patada'},
  cachorro:{mode:'carry',reach:0.82,speed:1.84,contact:'Pega com o focinho'},
  coelho:{mode:'push',reach:0.46,speed:1.45,contact:'Empurra com o nariz'},
  capivara:{mode:'push',reach:0.82,speed:1.24,contact:'Empurra com o focinho'},
  passaro:{mode:'fly',reach:0.44,speed:1.98,contact:'Pega com o bico'},
  dragao:{mode:'glide',reach:0.59,speed:1.85,contact:'Agarra a bolinha'},
}
export function createBallGame(pet, {returns=0,paused=false,onChange=()=>{}}={}) {
  const profile=profiles[pet.species] || profiles.gato
  const body={x:-0.18,z:-0.12,y:0,yaw:0.15,action:'parado'}
  const ball={x:BALL_HOME.x,z:BALL_HOME.z,y:BALL_RADIUS,vx:0,vy:0,vz:0,rollX:0,rollZ:0}
  const reach=profile.reach*(0.86+0.14*(pet.growth??0))
  let phase='ready', phaseTime=0, time=0, halfWidth=1.6, pausedNow=paused
  let completed=clamp(returns,0,3), ordinal=0, locked=false, savedContact=null, pawSide=1
  let pursuitDistance=0
  const fly=profile.mode==='fly' || profile.mode==='glide'
  function change(next) { phase=next;phaseTime=0;onChange() }
  function rest() { ball.vx=ball.vy=ball.vz=0 }
  function ready() {
    rest()
    Object.assign(ball,BALL_HOME,{y:BALL_RADIUS})
    completed=Math.max(completed,ordinal)
    body.action='feliz'
    change('ready')
  }
  function launch(target,strength=0,reduced=false) {
    if(locked || pausedNow || phase!=='ready' || completed>=3) return false
    ordinal=completed+1
    const x=clamp(target.x,-halfWidth,halfWidth), z=clamp(target.z,-2.0,1.23)
    let dx=x-ball.x, dz=z-ball.z
    if(Math.hypot(dx,dz)<0.30) dz=-0.4
    const d=Math.hypot(dx,dz)
    pursuitDistance=Math.min(1.65,Math.max(0.24,d*0.63))
    // A distância até a mira inclui o voo livre e, depois, a frenagem v²/2a.
    ball.vy=reduced?0:0.60+clamp(strength,0,1)*1.62
    const airTime=2*ball.vy/(9.81*(1-0.38))
    const speed=(Math.sqrt((friction*airTime)**2+2*friction*d)-friction*airTime)
      *(0.98+clamp(strength,0,1)*0.08)
    ball.vx=dx/d*speed
    ball.vz=dz/d*speed
    savedContact=null
    change('chase')
    return true
  }
  function roll(dt) {
    const wasGrounded=ball.y<=BALL_RADIUS+0.001 && ball.vy<=0
    if(wasGrounded) {
      const speed=Math.hypot(ball.vx,ball.vz)
      if(speed>0) {
        const ratio=Math.max(0,1-friction*dt/speed)
        ball.vx*=ratio;ball.vz*=ratio
      }
    } else {
      ball.vy-=9.81*dt
      ball.y+=ball.vy*dt
      if(ball.y<BALL_RADIUS) {
        ball.y=BALL_RADIUS
        ball.vy=ball.vy < -0.60 ? -ball.vy*0.38 : 0
      }
    }
    ball.x+=ball.vx*dt;ball.z+=ball.vz*dt
    ball.rollX+=ball.vz*dt/BALL_RADIUS
    ball.rollZ-=ball.vx*dt/BALL_RADIUS
    if(Math.abs(ball.x)>halfWidth) {
      ball.x=clamp(ball.x,-halfWidth,halfWidth)
      ball.vx=-Math.sign(ball.x)*Math.abs(ball.vx)*0.53
    }
    if(ball.z < -2.14 || ball.z>1.32) {
      ball.z=clamp(ball.z,-2.14,1.32)
      ball.vz=(ball.z<0?1:-1)*Math.abs(ball.vz)*0.52
    }
  }
  function walk(x,z,speed,dt,facing) {
    const dx=x-body.x,dz=z-body.z,gap=Math.hypot(dx,dz)
    const heading=facing??Math.atan2(dx,dz)
    body.yaw+=angle(heading-body.yaw)*(1-Math.exp(-dt*8))
    if(gap>0.004) {
      const step=Math.min(gap,speed*dt)
      body.x+=dx/gap*step;body.z+=dz/gap*step
    }
    return gap
  }
  function muzzle(lateral=0) {
    return {x:body.x+Math.sin(body.yaw)*reach+Math.cos(body.yaw)*lateral,
      z:body.z+Math.cos(body.yaw)*reach-Math.sin(body.yaw)*lateral}
  }
  function step(dt,reduced) {
    time+=dt;phaseTime+=dt
    if(phase==='ready') {
      body.y=0
      body.action=completed?'feliz':'parado'
      return
    }
    const homeX=BALL_HOME.x-ball.x,homeZ=BALL_HOME.z-ball.z
    const homeGap=Math.hypot(homeX,homeZ)
    const toOwner=Math.atan2(homeX,homeZ)
    if(phase==='chase') {
      roll(dt)
      const dx=ball.x-body.x,dz=ball.z-body.z
      const heading=Math.atan2(dx,dz)
      // Para empurrar, ele dá a volta e chega ao lado de trás da bola.
      const push=profile.mode==='push' || profile.mode==='bat'
      const swipe=profile.mode==='bat'?(ball.x>=BALL_HOME.x?-0.66:0.66):0
      const front=push?toOwner+swipe:heading
      pawSide=Math.sin(front)>0?-1:1
      const lateral=profile.mode==='bat'?pawSide*0.14:0
      const nose=muzzle(lateral)
      const x=ball.x-Math.sin(front)*reach-Math.cos(front)*lateral
      const z=ball.z-Math.cos(front)*reach+Math.sin(front)*lateral
      const gap=Math.hypot(dx,dz)
      const traveled=Math.hypot(ball.x-BALL_HOME.x,ball.z-BALL_HOME.z)
      const canCatch=traveled>=pursuitDistance || Math.hypot(ball.vx,ball.vz)<0.22
      const wrongSide=push && gap<reach*1.25 && Math.cos(front-heading)<0.2
      const side=(body.x-ball.x)*Math.cos(front)-(body.z-ball.z)*Math.sin(front)<0?-1:1
      const sidestep=wrongSide?side*0.42:0
      const lead=canCatch?0:0.22
      walk(x+Math.cos(front)*sidestep+ball.vx*lead,z-Math.sin(front)*sidestep+ball.vz*lead,
        phaseTime<0.16?0:profile.speed,dt,gap>reach+0.45?undefined:front)
      body.y=fly && !reduced ? 0.27*clamp((gap-reach)/0.72,0,1) : 0
      body.action=fly?'voar':gap<reach+0.14?'cheirar':'correr'
      if(canCatch && phaseTime>0.24 && Math.hypot(nose.x-ball.x,nose.z-ball.z)<0.16 && ball.y<0.29) {
        savedContact={x:ball.x,z:ball.z}
        body.y=0;rest();ball.y=BALL_RADIUS
        change('touch')
      }
    } else if(phase==='touch') {
      body.action='cheirar'
      if(phaseTime<(profile.mode==='bat'?0.30:0.40)) return
      if(profile.mode==='bat') {
        const speed=Math.sqrt(2*friction*homeGap)
        ball.vx=Math.sin(toOwner)*speed;ball.vz=Math.cos(toOwner)*speed
        ball.vy=reduced?0:0.33
      }
      change('return')
    } else if(profile.mode==='bat') {
      body.action='sentar'
      roll(dt)
      if(Math.hypot(ball.x-BALL_HOME.x,ball.z-BALL_HOME.z)<0.21) ready()
      else if(Math.hypot(ball.vx,ball.vz)<0.025 && phaseTime>0.5) change('chase')
    } else {
      const hx=BALL_HOME.x-body.x,hz=BALL_HOME.z-body.z
      const heading=Math.atan2(hx,hz)
      const targetX=BALL_HOME.x-Math.sin(heading)*reach
      const targetZ=BALL_HOME.z-Math.cos(heading)*reach
      walk(targetX,targetZ,profile.speed*0.78,dt,heading)
      const nose=muzzle()
      body.action=fly?'voar':'andar'
      const blend=1-Math.exp(-dt*14)
      const prevX=ball.x,prevZ=ball.z
      ball.x+=(nose.x-ball.x)*blend
      ball.z+=(nose.z-ball.z)*blend
      if(profile.mode==='push') {
        ball.rollZ-=(ball.x-prevX)/BALL_RADIUS
        ball.rollX+=(ball.z-prevZ)/BALL_RADIUS
      } else {
        body.y=fly && !reduced ? Math.min(0.29,phaseTime*0.6,homeGap*0.35):0
        ball.y+=((0.42+body.y)-ball.y)*blend
      }
      if(phaseTime>0.32 && homeGap<0.15) ready()
    }
  }
  return {
    body,ball,profile, get phase(){return phase},get time(){return time},get phaseTime(){return phaseTime},
    get paused(){return pausedNow},get returns(){return completed},get contact(){return savedContact},
    get pawSide(){return pawSide},
    get carried(){return phase==='return' && ['carry','fly','glide'].includes(profile.mode)},
    aim:null,
    lock(value){locked=value;if(value)this.aim=null},
    get locked(){return locked},
    acceptReturns(count) {
      if(count<=completed) return
      completed=clamp(count,0,3)
      ordinal=completed
      rest()
      Object.assign(ball,BALL_HOME,{y:BALL_RADIUS})
      phase='ready';phaseTime=0;this.aim=null
      body.y=0;body.action='feliz'
    },
    setWidth(w){halfWidth=clamp(w,0.51,1.23)},
    pause(value){if(pausedNow!==value) {pausedNow=value;this.aim=null;onChange()}},
    launch,
    preset(far,reduced) {
      const side=completed%2?-1:1
      return launch({x:halfWidth*(far?0.74:0.43)*side,z:far?-1.72:0.10},far?0.82:0.14,reduced)
    },
    step(seconds,reduced) {
      if(pausedNow) return
      let remaining=clamp(seconds,0,0.22)
      while(remaining>0.00001) {
        const dt=Math.min(1/60,remaining)
        step(dt,reduced)
        remaining-=dt
      }
    },
  }
}
