import React from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {Vector3} from 'three'
import HouseWorldView from '../src/world/HouseWorldView'
import CityWorldView from '../src/world/CityWorldView'
import PetStage3D from '../src/world/PetStage3D'
import ModelInspect from '../src/components/ModelInspect'
import {createBallGame} from '../src/world/petStageBall'

const root=createRoot(document.querySelector('main'))
const item={id:1,shape:'sofa',w:2,d:1,col:2,row:2,dir:0}
const room={code:'sala',name:'Sala',x:8,y:8,w:7,h:7,unlocked:true,items:[item]}
const rooms=[room],doors=[]
const pet={id:1,species:'gato',name:'Lua',colors:['#b77a48','#5d4437','#f2ddbb','#634632']}
const events=[]
let editing=false,game=null
const sceneName=location.search.slice(1)
function render(){
  if(sceneName==='house')root.render(<HouseWorldView rooms={rooms} doors={doors} activeRoom={room}
    editing={editing} onTapItem={(_,i)=>events.push(i.shape)}
    onPickTile={(tile,e,moving)=>events.push({tile,moving:!!moving})}
    onReleaseTile={()=>events.push('release')}/>)
  if(sceneName==='city')root.render(<CityWorldView avatar={{}} selectedCode={events.at(-1)}
    onSelectPlace={place=>{events.push(place.code);render()}}/>)
  if(sceneName==='garden')root.render(<PetStage3D pet={pet} onCall={()=>{events.push('call');return false}}
    onPoke={act=>events.push(act)} playGame={game}/>)
  if(sceneName==='shop')root.render(<ModelInspect item={{name:'Sofá',metadata:{shape:'sofa',width:2,height:1}}}/>)
}
window.orbitTest={
  events,
  edit(){editing=true;flushSync(render)},
  play(){game=createBallGame(pet);render()},
  get game(){return game},
  sample(){
    const c=window.renderCamera
    const dir=c.getWorldDirection(new Vector3())
    return {yaw:Math.atan2(-dir.x,-dir.z),pitch:Math.asin(-dir.y),span:c.right-c.left,position:c.position.toArray()}
  },
  project(x,y,z){
    const p=new Vector3(x,y,z).project(window.renderCamera)
    const r=document.querySelector('canvas').getBoundingClientRect()
    return {x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2}
  },
  head(){
    const head=window.renderScene.getObjectByName('cabeca').getWorldPosition(new Vector3())
    return this.project(...head.toArray())
  }
}
render()
