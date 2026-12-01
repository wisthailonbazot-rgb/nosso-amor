import { useLayoutEffect, useRef } from 'react'
import PetCanvas from '../render/PetCanvas'
import { Painter } from '../render/pixel'
import { desenharCena, desenharFrente, periodoDe } from '../render/petCena'
import { CHAO_FUNDO } from '../render/petPalco'

// Em um quadro panorâmico, o desenho original fica inteiro e as laterais
// prolongam a paisagem. O retângulo do próprio PetCanvas continua sendo o alvo do gesto.
export function PetStageFallback(props) {
  const background=useRef(null)
  const center=useRef(null)
  const tap=useRef(null)
  useLayoutEffect(()=>{
    const canvas=background.current, source=center.current.querySelector('.pet-canvas')
    const paper=document.createElement('canvas'), painter=new Painter(paper)
    function paint() {
      const width=canvas.clientWidth,height=canvas.clientHeight
      const tileWidth=source.clientWidth
      if(!width || !height || tileWidth>=width || !tileWidth) return
      const scale=Math.min(1,512/height)
      const w=Math.ceil(width*scale),h=Math.ceil(height*scale)
      if(canvas.width!==w) canvas.width=w
      if(canvas.height!==h) canvas.height=h
      const tile=Math.max(1,Math.round(tileWidth*scale))
      painter.resize(tile,canvas.height)
      const style={periodo:periodoDe(new Date().getHours()),triste:!!props.pet.sick}
      desenharCena(painter,{...style,chao:painter.h*CHAO_FUNDO})
      desenharFrente(painter,style)
      // O sol permanece no quadro interativo. As extensões laterais usam
      // somente céu e montanhas para que a reflexão não crie um segundo astro.
      const sunX={madrugada:.74,amanhecer:.2,dia:.78,entardecer:.8,noite:.72}[style.periodo]
      const sideWidth=Math.min(tile*.42,50*Math.max(1,Math.round(painter.h/108)))
      const skyHeight=Math.ceil(painter.h*.41)
      painter.ctx.drawImage(paper,sunX>.5?0:tile-sideWidth,0,sideWidth,skyHeight,
        Math.round(tile*sunX-sideWidth/2),0,sideWidth,skyHeight)
      const ctx=canvas.getContext('2d')
      const start=(canvas.width-tile)/2
      const count=Math.ceil(start/tile)
      for(let i=-count;i<=count;i++) {
        ctx.save()
        ctx.translate(Math.round(start+i*tile),0)
        if(i%2) { ctx.translate(tile,0);ctx.scale(-1,1) }
        ctx.drawImage(paper,0,0)
        ctx.restore()
      }
    }
    const observer=new ResizeObserver(paint)
    observer.observe(source)
    observer.observe(canvas)
    paint()
    return ()=>observer.disconnect()
  },[props.pet.sick])
  return <div className="pet-garden-fallback" ref={center}>
    <canvas className="pet-garden-panorama" ref={background} aria-hidden="true"
      onPointerDown={e=>{
        if(e.isPrimary && e.button===0 && !props.arrastando) tap.current={id:e.pointerId,x:e.clientX,y:e.clientY}
      }}
      onPointerMove={e=>{
        const p=tap.current
        if(p?.id===e.pointerId && Math.hypot(e.clientX-p.x,e.clientY-p.y)>8) tap.current=null
      }}
      onPointerUp={e=>{
        const p=tap.current
        if(p?.id!==e.pointerId) return
        tap.current=null
        if(!props.arrastando && Math.hypot(e.clientX-p.x,e.clientY-p.y)<=8) props.onCall?.()
      }}
      onPointerCancel={e=>{if(tap.current?.id===e.pointerId) tap.current=null}}
      onPointerLeave={e=>{if(tap.current?.id===e.pointerId) tap.current=null}} />
    <PetCanvas {...props} preencher />
  </div>
}
