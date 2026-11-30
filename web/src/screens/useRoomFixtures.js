import {useCallback,useEffect,useRef,useState,useSyncExternalStore} from 'react'

import {api} from '../api'
import {subscribe} from '../store'
import {createRoomAmbience} from '../world/lotAmbienceAudio.js'
import {aoMudarMudo,definirMudo,estaMudo} from '../jogoAudio.js'

function followMute(listener){
  const stop=aoMudarMudo(listener)
  window.addEventListener('storage',listener)
  return ()=>{stop();window.removeEventListener('storage',listener)}
}

// Layout and switch revisions advance independently. A delayed layout response
// can still contain an older light or music setting than the latest socket event.
export function reconcileRoomFixtures(incoming,previous,events) {
  if(!incoming.ambience)return incoming
  let ambience=incoming.ambience
  for(const [key,state] of Object.entries(ambience)){
    const prior=previous?.ambience?.[key],event=events.get(incoming.code+'/'+key)
    const confirmed=(event?.revision ?? -1)>(prior?.revision ?? -1) ? event : prior
    if(confirmed && confirmed.revision>state.revision){
      if(ambience===incoming.ambience)ambience={...ambience}
      ambience[key]={...state,enabled:confirmed.enabled,revision:confirmed.revision}
    }
  }
  return ambience===incoming.ambience ? incoming : {...incoming,ambience}
}

function playbackState(room) {
  return {water:room.ambience?.water?.enabled === true,music:room.ambience?.music?.enabled === true}
}

export function useRoomFixtures({room,setData,reload,setStatus,fixtureEvents}) {
  const audio=useRef(null)
  const [listeningRoom,setListeningRoom]=useState(null)
  const muted=useSyncExternalStore(followMute,estaMudo)
  function closeAudio(notify=false){
    const current=audio.current
    audio.current=null
    current?.player.dispose()
    if(current && notify)setListeningRoom(null)
  }
  useEffect(()=>()=>closeAudio(),[])
  useEffect(()=>{
    if(audio.current?.code!==room?.code)closeAudio(true)
    if(audio.current && room)audio.current.player.setState(playbackState(room))
  },[room])

  function listen(target,event) {
    if(audio.current?.code!==target.code){
      closeAudio(true)
      const player=createRoomAmbience(armed=>{
        if(audio.current?.player===player)setListeningRoom(armed?target.code:null)
      })
      audio.current={code:target.code,player}
    }
    if(audio.current.player.unlock(event)){
      setListeningRoom(target.code)
      audio.current.player.setState(playbackState(target))
    }
  }

  const pending=useRef(new Set())
  const [working,setWorking]=useState([])
  const apply=useCallback(({room_code,control,enabled,revision})=>{
    const key=room_code+'/'+control
    if((fixtureEvents.current.get(key)?.revision ?? -1)>revision)return
    fixtureEvents.current.set(key,{enabled,revision})
    setData(old=>{
      if(!old)return old
      return {...old,rooms:old.rooms.map(room=>{
        const previous=room.ambience?.[control]
        if(room.code!==room_code || !previous || previous.revision>revision)return room
        return {...room,ambience:{...room.ambience,[control]:{...previous,enabled,revision}}}
      })}
    })
  },[setData,fixtureEvents])

  useEffect(()=>subscribe('house_ambience', apply),[apply])

  async function toggle(room,control,event) {
    const switchState=room?.ambience?.[control]
    const key=room?.code+'/'+control
    if(!switchState || pending.current.has(key))return
    if((control==='music' || control==='water') && !switchState.enabled)listen(room,event)
    pending.current.add(key);setWorking([...pending.current])
    try{
      const state=await api.put('/api/house/room/'+room.code+'/ambience/'+control,{
        enabled:!switchState.enabled,revision:switchState.revision,
      })
      apply(state)
    }catch(error){
      await reload().catch(()=>{})
      setStatus({kind:'error',text:error.message})
    }finally{
      pending.current.delete(key);setWorking([...pending.current])
    }
  }
  function listenHere(target,event){
    if(estaMudo())definirMudo(false)
    listen(target,event)
  }
  return {toggle,working,listen:listenHere,muted,listening:listeningRoom!==null && listeningRoom===room?.code}
}
