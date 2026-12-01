import Icon from './Icon'
import './house-map.css'

import {placeMapLabels,streetAnchor} from '../world/lotInteractions'

function relativeRect(rect,origin) {
  return {left:rect.left-origin.left,right:rect.right-origin.left,
    top:rect.top-origin.top,bottom:rect.bottom-origin.top}
}

// Project everything first, then solve one layout in CSS pixels for this frame.
export function drawMapPins(pins,plan,places,pets,project,surface,clip,stage) {
  const view=relativeRect(clip,surface)
  const obstacles=selector=>Array.from(stage.querySelectorAll(selector),
    el=>relativeRect(el.getBoundingClientRect(),surface)).filter(r=>
      r.left<view.right && r.right>view.left && r.top<view.bottom && r.bottom>view.top)
  const controls=obstacles('.world-lens,.house-map-care')
  const labels=[]
  function add(key,point,body) {
    const pin=pins.current.get(key)
    if(pin && point && point.x>=view.left && point.x<=view.right && point.y>=view.top && point.y<=view.bottom)
      labels.push({key,...point,body,width:pin.offsetWidth,height:pin.offsetHeight})
  }
  for(const {key,head,foot,halfWidth} of pets) {
    add(key,head,{left:head.x-halfWidth,right:head.x+halfWidth,top:head.y-3,bottom:foot.y+3})
  }
  for(const place of places) {
    const point=project(place.x,place.z,place.height)
    add(place.key,place.key==='street' ? streetAnchor(plan,project,point,view,controls) : point)
  }
  const positions=placeMapLabels(labels,view,controls.concat(obstacles('.lot-label')))
  for(const [key,pin] of pins.current) {
    if(!positions.has(key))pin.removeAttribute('data-positioned')
  }
  for(const label of labels) {
    const rect=positions.get(label.key)
    if(!rect)continue
    const pin=pins.current.get(label.key)
    const transform=`translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`
    if(pin.style.transform!==transform)pin.style.transform=transform
    if(!pin.hasAttribute('data-positioned'))pin.dataset.positioned=''
    // The line stays behind the badge. Its endpoint follows the moving pet or place.
    const dx=label.x-Math.round(rect.left)-label.width/2
    const dy=label.y-Math.round(rect.top)-label.height/2
    const line=pin.firstElementChild
    line.style.width=Math.hypot(dx,dy)+'px'
    line.style.transform='rotate('+Math.atan2(dy,dx)+'rad)'
  }
}

export default function HouseMapPins({pins, places, pets, onActivate}) {
  const targets = [...places, ...pets.filter(p => p.species).map(p => ({
    key:'pet-' + p.id, label:p.name, name:'Cuidar de ' + p.name, icon:'paw',
  }))]
  return targets.map(({key, label, name, icon}) => <button key={key} type="button"
    className={'house-map-pin' + (icon === 'paw' ? ' resident' : '')}
    aria-label={name} data-lot-target={key} ref={el => {
      if (el) pins.current.set(key, el)
      else pins.current.delete(key)
    }}
    onClick={e => { if (e.detail === 0) onActivate(key) }}>
    <i className="house-map-leader" aria-hidden="true"/><span><Icon name={icon} size={14}/>{label}</span>
  </button>)
}

export function activatePin(key, props, places) {
  const place = places.find(p => p.key === key)
  if (place) props.onVisit?.(place.route)
  else {
    const resident = props.pets?.find(p => 'pet-' + p.id === key)
    if (resident) props.onTapPet?.(resident)
  }
}
