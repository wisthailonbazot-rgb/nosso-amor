import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { mediaUrl } from '../../api'
import { Paper } from './AlbumPaper'
import { dragProgress, paintCover, paintLeaf, panels } from './bookMotion'

const portraitLayout = window.matchMedia('(max-width: 620px) and (orientation: portrait)')
function subscribeLayout(notify) {
  portraitLayout.addEventListener('change',notify)
  return ()=>portraitLayout.removeEventListener('change',notify)
}
const isPortrait = ()=>portraitLayout.matches

function Leaf({ front, back, layer }) {
  return <div className="ab-turn" ref={layer} aria-hidden="true" inert>
    {Array.from({length:panels}, (_, i) => <div className="ab-slice" key={i} style={{width:(100/panels+.045)+'%'}}>
      <div className="ab-face"><div style={{width:panels*100+'%',left:-i*100+'%'}}>{front}</div></div>
      <div className="ab-face ab-back"><div style={{width:panels*100+'%',left:-(panels-1-i)*100+'%'}}>{back}</div></div>
    </div>)}
  </div>
}

export default function AlbumBook({ pages, detail, open, setOpen, index, setIndex, onEdit, onAdd, loading, sound, sharing, onSharing }) {
  const volume=useRef(null), layer=useRef(null), pointer=useRef(null), active=useRef(null)
  const frame=useRef(0), suppressClick=useRef(false), lightbox=useRef(null)
  const [turn,setTurn]=useState(null), [photo,setPhoto]=useState(null)
  const singlePage=useSyncExternalStore(subscribeLayout,isPortrait)
  useEffect(()=>{
    if(!singlePage)return
    const meta=document.querySelector('meta[name="viewport"]')
    if(!meta)return
    const previous=meta.content
    // The app shell locks zoom. Let the reader magnify text, drawings and photos.
    const readable=previous.split(',').filter(part=>!/^\s*(maximum-scale|user-scalable)\s*=/i.test(part)).join(',')
    if(previous===readable)return
    meta.content=readable
    return ()=>{if(meta.content===readable)meta.content=previous}
  },[singlePage])
  const spread=singlePage ? index : 2*Math.floor((index+1)/2)
  // One extra writable sheet follows the last memory, including in an empty book.
  const last=singlePage ? pages.length : 2*Math.floor((pages.length+1)/2)
  const rightIndex=Math.min(spread,last)
  const photoPage=photo && pages.some(p=>p.key===photo.key) && detail[photo.key]
  const visiblePhoto=photoPage && photoPage.photos.find(p=>p.id===photo.id)
  useLayoutEffect(()=>{
    if(!photo)return
    if(!visiblePhoto){setPhoto(null);return}
    if(!lightbox.current.open)lightbox.current.showModal()
  },[photo,visiblePhoto])

  function paint(m) {
    const phase=m.dir===1 ? m.progress : 1-m.progress
    if(m.cover) paintCover(volume.current,phase)
    else {
      if(!layer.current)return
      paintLeaf(layer.current,phase,m.width,m.grasp)
    }
    const p=m.progress
    if(p===0 || p===1){
      if(p!==m.contact || m.lifted){
        sound?.play(m.cover && phase===0 ? 'shut' : 'land',p===1 ? .85 : .55)
      }
      m.contact=p
      m.lastRustle=p
      m.lifted=false
    }else if(Math.abs(p-m.contact)>=.08 && !m.lifted){
      m.lifted=true
      m.lastRustle=p
      if(!m.cover)sound?.play('leaf')
      else if(m.contact===(m.dir===1 ? 0 : 1))sound?.play('cover')
    }else if(!m.cover && m.lifted && Math.abs(p-m.lastRustle)>=.25){
      m.lastRustle=p
      sound?.play('leaf',.7)
    }
  }
  useLayoutEffect(()=>{
    if(active.current) paint(active.current)
    else paintCover(volume.current,open?1:0)
  },[turn,open])
  useEffect(()=>{
    const cancel=()=>{
      if(active.current)sound?.stop()
      cancelAnimationFrame(frame.current)
      active.current=null
      pointer.current=null
      setTurn(null)
    }
    const hide=()=>{if(document.hidden)cancel()}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',cancel)
    window.addEventListener('blur',cancel)
    let lastWidth=volume.current.offsetWidth
    const observer=new ResizeObserver(()=>{
      const width=volume.current?.offsetWidth
      if(width && width!==lastWidth){lastWidth=width;cancel()}
    })
    observer.observe(volume.current)
    return ()=>{cancelAnimationFrame(frame.current);observer.disconnect();window.removeEventListener('blur',cancel)
      window.removeEventListener('pagehide',cancel);document.removeEventListener('visibilitychange',hide)}
  },[sound])

  function begin(dir, grasp=0) {
    if(active.current || (!open && dir<0)) return null
    const cover=!open || (dir<0 && rightIndex===0)
    const dest=rightIndex+dir*(singlePage ? 1 : 2)
    if(!cover && (dest<0 || dest>last)) return null
    const m={cover,dir,from:rightIndex,to:dest,width:volume.current.clientWidth/(singlePage ? 1 : 2),progress:0,grasp,
      contact:0,lastRustle:0,lifted:false}
    active.current=m
    setTurn(m)
    return m
  }
  function settle(m,commit) {
    const from=m.progress, to=commit?1:0, time=performance.now()
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const duration=reduced ? 1 : 330 + Math.abs(to-from)*(m.cover ? 1110 : 970)
    function animate(now) {
      if(active.current!==m)return
      const t=Math.max(0,Math.min(1,(now-time)/duration))
      m.progress=from+(to-from)*(t*t*(3-2*t))
      paint(m)
      if(t<1){frame.current=requestAnimationFrame(animate);return}
      if(commit){
        if(m.cover){setOpen(m.dir===1);setIndex(0)}
        else setIndex(m.to)
      }
      active.current=null
      setTurn(null)
    }
    frame.current=requestAnimationFrame(animate)
  }
  function automatic(dir) {
    const m=begin(dir)
    if(m)settle(m,true)
  }

  function down(e) {
    if(!e.isPrimary || e.button!==0 || active.current || !e.target.closest('.ab-volume'))return
    suppressClick.current=false
    const rect=volume.current.getBoundingClientRect()
    pointer.current={target:e.target,id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,time:e.timeStamp,
      speed:0,grasp:Math.max(-1,Math.min(1,2*(e.clientY-rect.top)/rect.height-1)),
      travel:Math.max(70,rect.width*(open ? .92 : .57))}
    // The printed photo can become the underside of a moving sheet. Keep capture on the scene.
    if(open)e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e) {
    const p=pointer.current
    if(!p || p.id!==e.pointerId)return
    const dx=e.clientX-p.x,dy=e.clientY-p.y
    let m=active.current
    if(!m){
      if(Math.max(Math.abs(dx),Math.abs(dy))<5)return
      if(Math.abs(dy)>Math.abs(dx)){suppressClick.current=true;pointer.current=null;return}
      suppressClick.current=true
      // Keep a stationary cover tap native. Transfer capture only once a drag is established.
      if(!open)e.currentTarget.setPointerCapture(e.pointerId)
      m=begin(dx<0?1:-1,p.grasp)
      if(!m){pointer.current=null;return}
    }
    const dt=e.timeStamp-p.time
    if(dt>0 && e.clientX!==p.lastX){
      p.speed=-(e.clientX-p.lastX)*m.dir/Math.max(4,dt)
      p.time=e.timeStamp
      p.lastX=e.clientX
    }
    m.progress=dragProgress(dx,m.dir,p.travel)
    paint(m)
  }
  function end(e,cancelled=false) {
    const p=pointer.current
    if(!p || p.id!==e.pointerId)return
    const m=active.current
    if(m && !cancelled)move(e)
    pointer.current=null
    if(m){
      const flick=e.timeStamp-p.time<100 && p.speed>.42 && m.progress>.075
      settle(m,!cancelled && (m.progress>=.4 || flick))
    }else if(open && !cancelled && !suppressClick.current && p.target.isConnected){
      suppressClick.current=true
      const tap=p.target.closest('button,.ab-paper')
      const side=tap?.closest('.ab-leaf')
      if(!singlePage && side && tap.matches('.ab-paper') && pages[Number(tap.dataset.index)]){
        const rect=side.getBoundingClientRect()
        const relative=(e.clientX-rect.left)/rect.width
        if(side.classList.contains('ab-right') && relative>.82 && rightIndex<last)return automatic(1)
        if(side.classList.contains('ab-left') && relative<.18)return automatic(-1)
      }
      if(singlePage && tap?.matches('.ab-paper') && pages[Number(tap.dataset.index)])return
      tap?.click()
    }
  }
  function sheet(pos,interactive=true) {
    if(pos<0)return <Paper inside/>
    if(pos>pages.length)return <div className="ab-endpaper"/>
    const meta=pages[pos],page=meta && detail[meta.key]
    if(meta && !page)return <div className="ab-paper"/>
    const enabled=interactive && open && !turn && !loading
    return <Paper key={meta?.key || pos} page={page} number={pos+1}
      onEdit={enabled && (!page || page.is_owner) ? (page?()=>onEdit(page):onAdd) : undefined}
      onPhoto={enabled && page ? p=>{sound?.play('photo');setPhoto({key:meta.key,id:p.id})} : undefined}/>
  }

  const leaf=turn && !turn.cover ? turn : null
  const low=leaf?Math.min(leaf.from,leaf.to):rightIndex
  const high=leaf?Math.max(leaf.from,leaf.to):rightIndex
  return <section className={'ab-desk'+(open?' ab-open':'')+(turn?.cover?' ab-moving-cover':'')} aria-label="Nosso livro de aventuras">
    <div className="ab-desk-light" aria-hidden="true"/>
    <div className="ab-scene" tabIndex={0} aria-label="Folhear álbum" aria-keyshortcuts="ArrowLeft ArrowRight" onKeyDown={e=>{
      if(e.key==='ArrowRight' || e.key==='ArrowLeft'){
        e.preventDefault()
        if(!e.repeat)automatic(e.key==='ArrowRight'?1:-1)
      }
    }} onPointerDown={down} onPointerMove={move} onPointerUp={e=>end(e)}
      onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>{if(e.target===e.currentTarget)end(e,true)}}
      onClickCapture={e=>{if(e.detail!==0 && suppressClick.current){e.preventDefault();e.stopPropagation()}}}>
      <div className="ab-volume" ref={volume}>
        {!singlePage && <div className="ab-leaf ab-left" inert={!open || !!turn}>{sheet(low-1)}</div>}
        <div className="ab-leaf ab-right" inert={!open || !!turn}>{sheet(high)}</div>
        {leaf && <Leaf layer={layer} front={sheet(low,false)} back={sheet(singlePage ? high : high-1,false)}/>}
        <button className="ab-cover" aria-label="Abrir a capa do álbum" aria-hidden={open || undefined} tabIndex={open?-1:0}
          onClick={()=>{if(!open)automatic(1)}}>
          <span className="ab-cover-front"/><span className="ab-cover-lining"><Paper inside/></span>
        </button>
      </div>
    </div>
    {singlePage && open && <nav className="ab-page-nav" aria-label="Navegação do álbum">
      <button type="button" disabled={!!turn} onClick={()=>automatic(-1)}>{rightIndex===0?'Capa':'Anterior'}</button>
      <span aria-live="polite" aria-atomic="true">{rightIndex===pages.length?'Nova página':`Página ${rightIndex+1} de ${pages.length}`}</span>
      <button type="button" disabled={!!turn || rightIndex===last} onClick={()=>automatic(1)}>Próxima</button>
    </nav>}
    {open && !turn && (singlePage ? [rightIndex] : [rightIndex-1,rightIndex]).map(i=>{
      const page=pages[i]
      if(!page)return null
      return <div key={page.key} className="ab-access" role="group" aria-label={'Acesso à página '+(i+1)}>
        <span>Página {i+1} · {page.is_owner ? (page.shared?'Compartilhada':'Privada') :
          page.owner_id==null ? 'Histórico compartilhado' : 'Compartilhada com você'}</span>
        {page.is_owner && <button type="button" disabled={loading || sharing || !detail[page.key]}
          onClick={()=>onSharing(page)}>{page.shared?'Revogar acesso do outro perfil':'Compartilhar com o outro perfil'}</button>}
      </div>
    })}
    {visiblePhoto && <dialog ref={lightbox} className="ab-lightbox" aria-label="Fotografia ampliada" onClose={()=>{sound?.play('land',.6);setPhoto(null)}}>
      <img src={mediaUrl(visiblePhoto.url)} alt={photoPage.title || 'Fotografia'}/><div><span>{photoPage.title || 'Fotografia'}</span><button autoFocus onClick={()=>lightbox.current.close()}>Fechar foto</button></div>
    </dialog>}
  </section>
}
