import {useCallback, useEffect, useRef, useState} from 'react'
import {Link, useLocation, useNavigate} from 'react-router-dom'

import {api} from '../api'
import CityCanvas from '../render/CityCanvas'
import {CITY_PLACES} from '../render/cityMap'
import CityWalkPanel from '../components/CityWalkPanel'
import Icon from '../components/Icon'
import {useCityWalk} from './useCityWalk'

export default function City() {
  const [avatars,setAvatars]=useState({mine:null,partner:null,partnerName:''})
  const location=useLocation()
  const navigate=useNavigate()
  const [Scene,setScene]=useState(null)
  const flat=location.state?.flat === true
  const selected=CITY_PLACES.find(place=>place.code===location.state?.place)
  const action=useRef(null)
  const updateMap=useCallback((place,flat)=>{
    const {pathname,search,hash,state}=location
    navigate({pathname,search,hash},{replace:true,state:{...state,place:place?.code,flat}})
  },[location,navigate])
  function selectPlace(place){
    if(place===selected)action.current?.focus()
    else updateMap(place,flat)
  }
  useEffect(()=>{if(selected)action.current?.focus()},[selected])
  const walk=useCityWalk()
  useEffect(()=>{
    let alive=true
    api.get('/api/avatar').then(data=>{
      if(alive)setAvatars({mine:data.config,partner:data.partner?.config,partnerName:data.partner?.name || ''})
    }).catch(()=>{})
    return ()=>{alive=false}
  },[])
  useEffect(()=>{
    if(flat || Scene)return
    let alive=true
    import('../world/CityWorldView.jsx').then(module=>{
      if(alive)setScene(()=>module.default)
    }).catch(()=>{if(alive)updateMap(selected,true)})
    return ()=>{alive=false}
  },[flat,Scene,selected,updateMap])
  const props={avatar:avatars.mine,partnerAvatar:avatars.partner,partnerName:avatars.partnerName,
    selectedCode:!walk.active && selected?.code,pet:walk.data?.pet,walk:walk.active,onPlanStop:walk.go,onSelectPlace:selectPlace}
  return <section className="city-guide">
    <header className="city-guide-heading">
      <h1 className="screen-title">Cidade do casal</h1>
      <button type="button" className="city-format" onClick={()=>updateMap(selected,!flat)}>
        {flat?'Explorar o bairro':'Ver mapa fixo'}
      </button>
    </header>
    <p className="city-guide-help">{walk.active
      ? 'Escolha no mapa a próxima parada do passeio.'
      : 'Escolha um prédio para ver compras e serviços. Toque na rua para caminhar.'}
      {!flat && ' Arraste para girar o bairro.'}</p>
    {flat ? <CityCanvas {...props}/> : Scene ? <Scene {...props} onFallback={()=>updateMap(selected,true)}/>
      : <div className="lot-loading" role="status">Abrindo o bairro…</div>}
    {selected && !walk.active && <section className="city-address" aria-labelledby="city-address-name">
      <span className="city-address-icon"><Icon name={selected.icon} size={24}/></span>
      <div><h2 id="city-address-name">{selected.name}</h2><p>{selected.hint}</p></div>
      <div className="city-address-actions">{selected.actions.map(({label,to},index)=>
        <Link key={to} to={to} ref={index===0?action:null}
          state={{place:selected.code,flat}}>{label}</Link>)}</div>
    </section>}
    <CityWalkPanel walk={walk}/>
  </section>
}
