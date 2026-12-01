import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {api} from '../api'
import {subscribe} from '../store'
import {furnitureAction} from '../world/lotInteractions'

function Supplies({busy,onCare}) {
  const [items,setItems]=useState([])
  const [code,setCode]=useState('')
  const [error,setError]=useState('')
  const request=useRef(0), mounted=useRef(false)
  const refresh=useCallback(async ()=>{
    const serial=++request.current
    try {
      const inventory=await api.get('/api/pet/items')
      if(serial!==request.current)return
      setItems(inventory.items.filter(i=>i.quantity>0 && i.subcategory==='comida'))
      setError('')
    } catch(e) {
      if(serial===request.current)setError(e.message)
    }
  },[])
  useEffect(()=>{
    mounted.current=true
    refresh()
    const off=subscribe('inventory',event=>{if(event?.category==='pet')refresh()})
    const resume=subscribe('resumed',refresh)
    return ()=>{mounted.current=false;request.current++;off();resume()}
  },[refresh])
  if(error)return <div role="status">{error} <button type="button" onClick={refresh}>Tentar de novo</button></div>
  const item=items.find(i=>i.code===code) || items[0]
  if(!item)return null
  const action=item.effect?.hygiene && !item.effect.hunger ? 'bathe' : 'feed'
  return <div className="house-map-buttons">
    {items.length>1 && <select aria-label="Escolher item de cuidado" value={item.code} disabled={busy}
      onChange={e=>setCode(e.target.value)}>{items.map(i=><option key={i.code} value={i.code}>{i.name} × {i.quantity}</option>)}</select>}
    <button type="button" disabled={busy} onClick={async ()=>{
      await onCare(action,item)
      if(mounted.current)refresh()
    }}>{action==='bathe' ? 'Dar banho' : 'Oferecer '+item.name.toLowerCase()}</button>
  </div>
}

export default function HouseMapActions({catalog,pets,selected,room,busy,notice,onSelect,onClose,onCare,onTapItem}) {
  const heading=useRef(null), summary=useRef(null)
  const trigger=useRef(null)
  useLayoutEffect(()=>{
    if(!selected)return
    const active=document.activeElement
    trigger.current=active?.closest('button') || summary.current
    heading.current?.focus()
  },[selected?.id])
  function close() {
    onClose()
    const back=trigger.current
    if(back?.isConnected && back.offsetWidth)back.focus()
    else summary.current?.focus()
  }
  return <div className="house-map-actions">
    {selected && <section className="house-map-care" aria-labelledby="house-care-title"
      onKeyDown={e=>{if(e.key==='Escape' && !busy){e.stopPropagation();close()}}}>
      <div className="row between"><h3 id="house-care-title" ref={heading} tabIndex={-1}>{selected.name}</h3>
        <button type="button" disabled={busy} onClick={close} aria-label="Fechar cuidados">Fechar</button></div>
      {selected.stats && <p className="house-map-stats">Saciedade {selected.stats.hunger} · Higiene {selected.stats.hygiene}</p>}
      <div className="house-map-buttons" role="group" aria-label={'Cuidados de '+selected.name}>
        <button type="button" disabled={busy} onClick={()=>onCare('cuddle')}>Fazer carinho</button>
        <button type="button" disabled={busy} onClick={()=>onCare('brush')}>Escovar</button>
        <button type="button" disabled={busy} onClick={()=>onCare('call')}>Chamar pelo nome</button>
        {selected.room_code!==room.code && room.unlocked &&
          <button type="button" disabled={busy} onClick={()=>onCare('move')}>Trazer para {room.name}</button>}
        <button type="button" disabled={busy} onClick={()=>onCare('garden')}>Ir ao jardim com {selected.name}</button>
      </div>
      <Supplies key={selected.id} busy={busy} onCare={onCare}/>
      <p role="status">{busy ? 'Aguarde…' : notice}</p>
    </section>}
    <details><summary ref={summary}>Pontos do mapa</summary>
      <div className="house-map-buttons">
        {pets.map(p=><button type="button" key={p.id} disabled={busy}
          onClick={()=>onSelect(p)}>Cuidar de {p.name}</button>)}
        <Link to="/pet">{pets.length ? 'Visitar o jardim' : 'Adotar um bichinho'}</Link>
        <Link to="/nos">Escrivaninha do casal</Link>
        <Link to="/cidade">Rua para a cidade</Link>
        {room.items.filter(i=>furnitureAction(i,pets.length>0)).map(i=>
          <button type="button" key={i.id} onClick={event=>onTapItem(room,i,event)}>{i.name || catalog.find(item=>item.code===i.code)?.name || `Objeto na coluna ${i.col+1}, linha ${i.row+1}`}</button>)}
      </div>
    </details>
  </div>
}
