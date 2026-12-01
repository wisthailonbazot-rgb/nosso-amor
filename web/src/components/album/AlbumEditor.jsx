import { useEffect, useRef, useState } from 'react'
import { api, mediaUrl } from '../../api'
import { today } from '../../lib/dates'
import { Paper, inks } from './AlbumPaper'
import { useAlbumDictation } from './useAlbumDictation'

const colors=['Sépia','Vermelho','Petróleo','Ocre','Violeta']
export async function copyPhoto(url) {
  try {
    const response=await fetch(mediaUrl(url))
    if(response.ok)return new File([await response.blob()],'lembranca.jpg',{type:'image/jpeg'})
  }catch{
    // A failed download and an interrupted download have the same recovery.
  }
  throw new Error('A foto não abriu. Tente novamente.')
}

export default function AlbumEditor({ initial, number, close, onSaved, sound, dictation }) {
  const [page,setPage]=useState(()=>({key:crypto.randomUUID(),revision:0,title:'',body:'',day:today(),photos:[],strokes:[],...initial}))
  const [mode,setMode]=useState('Escrever'), [color,setColor]=useState(inks[0]), [width,setWidth]=useState(3)
  const [current,setCurrent]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('')
  const [conflict,setConflict]=useState(false), [discard,setDiscard]=useState(false), [dirty,setDirty]=useState(false)
  const dialog=useRef(null), blobs=useRef([]), stroke=useRef(null), operation=useRef(crypto.randomUUID())
  const pointer=useRef(null), mounted=useRef(false)
  const voice=useAlbumDictation(sound,text=>{
    operation.current=crypto.randomUUID()
    setPage(p=>({...p,body:(p.body.trimEnd()+(p.body.trim()?' ':'')+text).slice(0,1600)}))
    setDirty(true)
    setError('')
  },setError)
  useEffect(()=>{
    const node=dialog.current
    mounted.current=true
    node.showModal()
    return ()=>{mounted.current=false;sound.stopPen();node.close();blobs.current.forEach(u=>URL.revokeObjectURL(u))}
  },[sound])
  useEffect(()=>{
    if(!dirty) return
    const before=e=>{e.preventDefault();e.returnValue=''}
    window.addEventListener('beforeunload',before)
    return ()=>window.removeEventListener('beforeunload',before)
  },[dirty])
  function change(values, cue) {
    if(cue)sound.play(cue)
    operation.current=crypto.randomUUID()
    setPage(p=>({...p,...values}));setDirty(true);setError('')
  }
  function cancel() {
    if(busy)return
    voice.cancel()
    sound.play('tool',.68)
    if(dirty)setDiscard(true);else close()
  }
  function selectMode(next) {
    if(next===mode)return
    voice.cancel()
    stroke.current=null
    pointer.current=null
    setCurrent(null)
    setMode(next)
    sound.play('tool',.68)
  }
  function editText(field,e) {
    const type=e.nativeEvent.inputType
    const cue=type?.startsWith('delete') ? 'erase' :
      ['insertText','insertCompositionText','insertLineBreak','insertParagraph'].includes(type) ? 'write' : null
    if(!cue)sound.stopPen()
    change({[field]:e.target.value},cue)
  }
  function attach(files) {
    const picked=Array.from(files || [])
    if(!picked.length)return
    if(picked.length+page.photos.length>4){setError('Cabem quatro fotos por folha. Você pode acrescentar outra página.');return}
    if(picked.some(f=>f.size>12*1024*1024)){setError('Escolha fotos de até 12 MB cada.');return}
    const photos=picked.map(file=>{const url=URL.createObjectURL(file);blobs.current.push(url);return {file,url,id:crypto.randomUUID()}})
    change({photos:[...page.photos,...photos]},'photo')
  }
  const point=(e,rect)=>[e.clientX-rect.left,e.clientY-rect.top].map((v,i)=>Math.round(Math.max(0,Math.min(1,v/(i?rect.height:rect.width)))*1000))
  function begin(e) {
    if(!e.isPrimary || e.button!==0 || stroke.current || page.strokes.length>=180)return
    e.currentTarget.setPointerCapture(e.pointerId)
    const first=point(e,e.currentTarget.getBoundingClientRect())
    pointer.current=e.pointerId
    stroke.current={color,width,points:[first]}
    setCurrent(stroke.current)
  }
  function move(e) {
    if(!stroke.current || pointer.current!==e.pointerId)return
    const s=stroke.current, next=point(e,e.currentTarget.getBoundingClientRect()), last=s.points.at(-1)
    if(Math.hypot(next[0]-last[0],next[1]-last[1])<3)return
    if(s.points.length>=900) s.points=s.points.filter((_,i)=>i%2===0)
    sound.play('draw',Math.min(1,.5+Math.hypot(next[0]-last[0],next[1]-last[1])/55))
    s.points.push(next);setCurrent({...s})
  }
  function end(e) {
    if(!stroke.current || pointer.current!==e.pointerId)return
    if(e.type==='pointerup')move(e)
    const s=stroke.current;stroke.current=null;pointer.current=null
    sound.stopPen()
    change({strokes:[...page.strokes,s]});setCurrent(null)
  }
  const forkKey=useRef(crypto.randomUUID())
  async function save(asCopy=false) {
    if(busy || voice.phase!=='idle')return
    setBusy(true);setError('')
    try {
      const form=new FormData(), refs=[]
      let index=0
      for(const photo of page.photos) {
        const file=photo.file || (asCopy?await copyPhoto(photo.url):null)
        if(file){refs.push('@'+index++);form.append('files',file,file.name)}
        else refs.push(photo.id)
      }
      form.append('content',JSON.stringify({revision:asCopy?0:page.revision,change:operation.current,
        title:page.title,body:page.body,day:page.day,photos:refs,strokes:page.strokes}))
      const saved=await api.put('/api/couple/album/'+(asCopy?forkKey.current:page.key),form,{timeoutMs:90000})
      if(mounted.current){sound.play('save');onSaved(saved)}
    }catch(e){setError(e.message);if(e.status===409)setConflict(true)}
    finally{setBusy(false)}
  }
  const surface=<div className="ab-draw-surface" aria-label="Área para desenhar na página"
    onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}/>
  return <dialog ref={dialog} className="ab-editor" aria-labelledby="ab-edit-title" data-album-audio onCancel={e=>{e.preventDefault();cancel()}}>
    <header><h2 id="ab-edit-title">{page.revision?'Editar página':'Nova página'}</h2>
      <button type="button" onClick={cancel} disabled={busy} aria-label="Fechar editor">×</button></header>
    <div className="ab-editor-scroll">
      {(!page.revision || conflict) && <p className="ab-private-note">A nova folha será privada. Depois de guardar, você pode compartilhá-la no álbum.</p>}
      <div className="ab-tools">{['Escrever','Fotografias','Desenhar'].map((m,i)=><button key={m} onClick={()=>selectMode(m)} aria-pressed={mode===m}><span aria-hidden="true">{['✎','▧','∿'][i]}</span> {m}</button>)}</div>
      {mode==='Escrever' && <div className="ab-writing">
        <label>Data da lembrança<input type="date" value={page.day} onChange={e=>change({day:e.target.value},'tool')}/></label>
        <label>Título<input aria-label="Título" maxLength={80} value={page.title} placeholder="O nome dessa aventura" onBlur={()=>sound.stopPen()} onChange={e=>editText('title',e)}/></label>
        <label>Lembrança<textarea aria-label="Lembrança" maxLength={1600} rows={7} value={page.body} placeholder="O que você quer guardar desse dia?" onBlur={()=>sound.stopPen()} onChange={e=>editText('body',e)}/></label>
        {dictation && <button type="button" disabled={voice.phase==='requesting' || voice.phase==='transcribing' || (voice.phase==='idle' && page.body.length>=1600)}
          onClick={voice.phase==='recording'?voice.finish:voice.start}>
          {{idle:'Ditar lembrança',requesting:'Preparando microfone…',recording:'Concluir ditado',transcribing:'Transcrevendo…'}[voice.phase]}
        </button>}
      </div>}
      {mode==='Fotografias' && <div className="ab-photo-tools">
        <div className="ab-uploads"><label>Escolher fotos<input type="file" accept="image/*" multiple onChange={e=>{attach(e.target.files);e.target.value=''}}/></label>
          <label>Tirar foto<input type="file" accept="image/*" capture="environment" onChange={e=>{attach(e.target.files);e.target.value=''}}/></label></div>
        <small>{page.photos.length} de 4 fotos</small>
        {page.photos.map((p,i)=><div data-album-audio className="ab-photo-row" key={p.id}><img src={mediaUrl(p.url)} alt={'Fotografia '+(i+1)}/><button onClick={()=>change({photos:page.photos.filter(x=>x.id!==p.id)},'remove')}>Retirar foto {i+1}</button></div>)}
      </div>}
      {mode==='Desenhar' && <div className="ab-drawing-tools">
        <div className="ab-palette">{inks.map((c,i)=><button key={c} onClick={()=>{if(c!==color){setColor(c);sound.play('tool',.68)}}} aria-label={'Tinta '+colors[i]} aria-pressed={c===color} style={{backgroundColor:c}}/>)}
          <select aria-label="Espessura do traço" value={width} onChange={e=>{sound.play('tool');setWidth(Number(e.target.value))}}><option value={3}>Fina</option><option value={6}>Média</option><option value={10}>Grossa</option></select>
          <button disabled={!page.strokes.length} onClick={()=>change({strokes:page.strokes.slice(0,-1)},'undo')}>Desfazer</button></div>
        <small>{page.strokes.length>=180?'A folha está cheia de traços.':'Desenhe sobre o papel com o dedo ou o mouse.'}</small>
      </div>}
      <div className={'ab-editor-preview'+(mode==='Desenhar'?' ab-drawing':'')}><Paper page={page} number={number} current={current} drawing={mode==='Desenhar'?surface:null}/></div>
    </div>
    {error && <div className="ab-error" role="alert">{error}</div>}
    {discard?<div className="ab-editor-bottom"><span>Sair sem guardar?</span><button onClick={()=>{setDiscard(false);sound.play('tool',.68)}}>Continuar editando</button><button data-album-audio onClick={()=>{voice.cancel();sound.play('tool',.68);close()}}>Descartar</button></div>:
      <div className="ab-editor-bottom"><button data-album-audio onClick={cancel} disabled={busy}>Cancelar</button><button className="ab-save" disabled={busy || !page.day || voice.phase!=='idle'} onClick={()=>save(conflict)}>{busy?'Guardando…':conflict?'Guardar como nova folha':'Guardar página'}</button></div>}
  </dialog>
}
