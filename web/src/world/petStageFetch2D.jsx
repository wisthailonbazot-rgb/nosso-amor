import {useEffect,useRef} from 'react'
import {Painter} from '../render/pixel'
import {drawPet} from '../render/PetCanvas'
import {desenharCena,desenharFrente,periodoDe} from '../render/petCena'
import {BALL_HOME,BALL_RADIUS} from './petStageBall'
import {bindBallAim} from './petStageBallAim'

export default function PetStageFetch2D({pet,game,arrastando}) {
  const canvas=useRef(null), latest=useRef(null), repaint=useRef(null)
  latest.current={pet,arrastando}
  useEffect(()=>{
    const element=canvas.current,painter=new Painter(element)
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame=0,last=0,width=0,height=0,half=1
    function project(x,y,z) {
      const perspective=1/(1-z*0.095)
      return {x:width*(0.5+x*perspective/(2*half+0.95)),
        y:height*(0.78+(z*perspective)*0.078)-y*height*0.24*perspective, scale:perspective}
    }
    function floorAt(cx,cy) {
      const box=element.getBoundingClientRect()
      const t=((cy-box.top)/box.height-0.78)/0.078
      const z=t/(1+t*0.095)
      if(!Number.isFinite(z) || z< -4.5 || cy < box.top+box.height*.57) return null
      return {x:((cx-box.left)/box.width-.5)*(2*half+0.95)*(1-z*.095),z}
    }
    function draw(t) {
      frame=0
      if(document.hidden){last=0;return}
      const reduced=motion.matches, data=latest.current.pet
      const dt=last?Math.min(0.18,(t-last)/1000):1/60
      last=t;game.step(dt,reduced)
      const phase=reduced?0:game.time*1000
      const style={t:phase,periodo:periodoDe(new Date().getHours()),triste:data.sick}
      desenharCena(painter,{...style,chao:height*0.6})
      const ctx=painter.ctx
      for(const target of [BALL_HOME,game.aim]) {
        if(!target) continue
        const m=project(target.x,0,target.z)
        ctx.strokeStyle='#fff0bb';ctx.lineWidth=Math.max(1,height/200)
        ctx.beginPath();ctx.ellipse(m.x,m.y,height*.052*m.scale,height*.016*m.scale,0,0,Math.PI*2);ctx.stroke()
      }
      const {body,ball}=game, a=project(body.x,body.y,body.z), ground=project(ball.x,0,ball.z)
      const bp=project(ball.x,ball.y,ball.z)
      const feet=project(body.x,0,body.z)
      ctx.fillStyle='#35432c32'
      ctx.beginPath();ctx.ellipse(feet.x,feet.y,Math.min(width*.12,height*.10)*feet.scale,
        Math.max(2,height*.012*feet.scale),0,0,Math.PI*2);ctx.fill()
      const radius=Math.max(4,height*0.24*BALL_RADIUS*bp.scale)
      function drawBall() {
        ctx.fillStyle='#32402d64'
        ctx.beginPath();ctx.ellipse(ground.x,ground.y,radius*.94,radius*.34,0,0,Math.PI*2);ctx.fill()
        ctx.save();ctx.translate(bp.x,bp.y);ctx.rotate(reduced?0:ball.rollZ+ball.rollX*0.4)
        ctx.fillStyle='#ca5938';ctx.strokeStyle='#703a29';ctx.lineWidth=1.5
        ctx.beginPath();ctx.arc(0,0,radius,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.clip()
        ctx.strokeStyle='#ffe8ad';ctx.lineWidth=Math.max(2,radius*0.18)
        ctx.beginPath();ctx.arc(radius*0.88,radius*0.78,radius*1.08,0,Math.PI*2);ctx.stroke()
        ctx.beginPath();ctx.arc(-radius*0.98,-radius*0.45,radius*0.88,0,Math.PI*2);ctx.stroke()
        ctx.restore()
      }
      if(ball.z<body.z && !game.carried) drawBall()
      ctx.save()
      const facing=Math.sin(body.yaw)<-0.05?-1:1
      ctx.translate(a.x,0);ctx.scale(facing,1);ctx.translate(-a.x,0)
      const scale=Math.min(width*0.60/80,height*0.42/60)*a.scale
      drawPet(painter,{...data,action:body.action,prop:null,
        mirar:{dx:Math.tanh((ball.x-body.x)*facing),dy:-0.15}},phase,scale,{cx:a.x,chao:a.y})
      ctx.restore()
      if(ball.z>=body.z || game.carried) drawBall()
      desenharFrente(painter,style)
      if(!game.paused && (game.phase!=='ready' || !reduced)) refresh()
    }
    function refresh(){if(!frame) frame=requestAnimationFrame(draw)}
    function resize() {
      const density=Math.min(1,500/Math.max(element.clientWidth,element.clientHeight,1))
      width=Math.max(1,Math.round(element.clientWidth*density))
      height=Math.max(1,Math.round(element.clientHeight*density))
      painter.resize(width,height)
      half=Math.max(0.65,Math.min(1.48,width/height+0.27))
      game.setWidth(half)
      refresh()
    }
    repaint.current=refresh
    const unbind=bindBallAim(element,()=>latest.current.arrastando?null:game,floorAt,refresh)
    const observer=new ResizeObserver(resize);observer.observe(element)
    function wake(){last=0;refresh()}
    document.addEventListener('visibilitychange',wake);motion.addEventListener('change',wake)
    resize()
    return ()=>{
      repaint.current=null;unbind();observer.disconnect();cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange',wake);motion.removeEventListener('change',wake)
    }
  },[game])
  useEffect(()=>{repaint.current?.()})
  return <canvas className="pet-garden-gl pet-fetch-pixel" ref={canvas} role="img"
    aria-label={`${pet.name} brincando de buscar. Use Jogar perto ou Jogar longe para lançar a bola.`}/>
}
