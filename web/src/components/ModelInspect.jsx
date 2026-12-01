import { useEffect, useRef, useState } from 'react'
import ItemPreview from './ItemPreview'
import './modelInspect.css'

export default function ModelInspect({item,onClose}) {
  const dialog=useRef(null),host=useRef(null),world=useRef(null)
  const [mode,setMode]=useState('loading')
  useEffect(()=>{
    const el=dialog.current,returnTo=document.activeElement
    el.showModal()
    return ()=>{el.close();returnTo?.focus()}
  },[])
  useEffect(()=>{
    let active=true,scene
    const fail=()=>{if(active){setMode('image');scene?.dispose();world.current=null;scene=null}}
    import('../world/showroomScene').then(({mountShowroom})=>{
      if(!active)return
      try {
        scene=mountShowroom(host.current,item,fail,()=>{if(active)setMode('ready')})
        world.current=scene
      } catch {fail()}
    }).catch(fail)
    return ()=>{active=false;scene?.dispose();world.current=null}
  },[item])
  const m=item.metadata
  return <dialog ref={dialog} className="model-inspect" aria-labelledby="inspect-name"
    onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===dialog.current)onClose()}}>
    <article>
      <header><h2 id="inspect-name">{item.name}</h2><button type="button" aria-label="Fechar visualização" onClick={onClose}>×</button></header>
      <div className="model-inspect-scene">
        <div ref={host} className="model-inspect-surface"/>
        {mode!=='ready' && <div className="model-inspect-poster"><ItemPreview item={item} scale={1.4}/></div>}
      </div>
      <footer>
        <span>Ocupa {m.width} × {m.height} quadrados no piso</span>
        {mode==='ready' && <span className="model-turns"><button type="button" onClick={()=>world.current?.turn(-1)} aria-label="Girar móvel à esquerda">↶</button><button type="button" onClick={()=>world.current?.turn(1)} aria-label="Girar móvel à direita">↷</button></span>}
      </footer>
    </article>
  </dialog>
}
