import {useEffect, useState} from 'react'
import {Link, useNavigate} from 'react-router-dom'

import {api} from '../api'
import CityCanvas from '../render/CityCanvas'
import {CITY_PLACES} from '../render/cityMap'
import CityWalkPanel from '../components/CityWalkPanel'
import Icon from '../components/Icon'
import {useCityWalk} from './useCityWalk'

const PLACE_ICON = {
  casa: 'sofa', fliperama: 'game', petshop: 'paw',
  mercado: 'bag', praca: 'camera', missoes: 'check',
}

export default function City() {
  const [avatars,setAvatars]=useState({mine:null,partner:null,partnerName:''})
  const [Scene,setScene]=useState(null),[flat,setFlat]=useState(false)
  const navigate=useNavigate()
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
    }).catch(()=>{if(alive)setFlat(true)})
    return ()=>{alive=false}
  },[flat,Scene])
  const props={avatar:avatars.mine,partnerAvatar:avatars.partner,partnerName:avatars.partnerName,
    pet:walk.data?.pet,walk:walk.active,onPlanStop:walk.go,onEnter:place=>navigate(place.route)}
  return <>
    <h1 className="screen-title">Cidade do casal</h1>
    <p className="muted small city-help">{walk.active
      ? 'Escolha a próxima parada do passeio no mapa ou na lista abaixo.'
      : 'Toque na calçada para caminhar ou em um prédio para ir até a porta e entrar.'}</p>
    {flat ? <>
      <CityCanvas {...props}/>
      <div className="lot-render-choice"><button type="button" onClick={()=>setFlat(false)}>Abrir bairro em 3D</button></div>
    </> : Scene ? <Scene {...props} onFallback={()=>setFlat(true)}/>
      : <div className="lot-loading" role="status">Preparando o bairro em 3D…</div>}
    <CityWalkPanel walk={walk}/>
    {!walk.active && <nav className="city-places" aria-label="Lugares da cidade">
      {CITY_PLACES.map(place=><Link key={place.code} to={place.route} className="city-place-card">
        <span className="city-place-icon"><Icon name={PLACE_ICON[place.code]} size={20}/></span>
        <span className="grow"><strong>{place.name}</strong><small>{place.hint}</small></span>
        <span aria-hidden="true">›</span>
      </Link>)}
    </nav>}
  </>
}
