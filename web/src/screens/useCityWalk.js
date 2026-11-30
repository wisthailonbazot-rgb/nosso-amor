import {useCallback,useEffect,useRef,useState} from 'react'
import {api} from '../api'
import {subscribe} from '../store'
import {CITY_PLACES} from '../render/cityMap'

const nameOf=code=>CITY_PLACES.find(p=>p.code===code)?.name || code

export function useCityWalk() {
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const latest=useRef(0),pending=useRef(false),alive=useRef(true),offset=useRef(0)
  const refresh=useCallback(async()=>{
    const id=++latest.current,start=Date.now()
    try {
      const result=await api.get('/api/pet/walk')
      if(!alive.current || id!==latest.current)return
      const time=Date.parse(result.server_now)
      if(Number.isFinite(time))offset.current=time-(start+Date.now())/2
      setData({...result,active:result.active && {...result.active,serverOffsetMs:offset.current}})
      setError('')
    } catch(e){if(alive.current && id===latest.current)setError(e.message)}
  },[])
  const absorb=useCallback(row=>{
    if(!row || row.kind!=='walk' || !alive.current)return
    latest.current++
    setData(old=>{
      if(!old || old.pet?.id!==row.pet_id)return old
      if(old.active?.id===row.id && old.active.revision>row.revision)return old
      return {...old,active:row.status==='active'?{...row,serverOffsetMs:offset.current}:null}
    })
    if(row.status==='completed')setMessage('De volta a casa. As descobertas ficaram no caderno.')
    else if(row.status==='cancelled')setMessage('Passeio encerrado.')
    else if(row.status==='active' && !row.progress.leg && row.progress.at!=='casa')setMessage('Chegaram a '+nameOf(row.progress.at)+'.')
    else setMessage('')
  },[])
  useEffect(()=>{
    alive.current=true
    refresh()
    const off=[subscribe('pet_recreation',row=>{
      if(row?.kind==='walk'){absorb(row);refresh()}
    }),subscribe('resumed',refresh),subscribe('pet',refresh)]
    const onVisible=()=>{if(!document.hidden)refresh()}
    document.addEventListener('visibilitychange',onVisible)
    return ()=>{alive.current=false;latest.current++;off.forEach(fn=>fn());document.removeEventListener('visibilitychange',onVisible)}
  },[refresh,absorb])
  const command=useCallback(async(path,body)=>{
    if(pending.current)return null
    pending.current=true;setBusy(true);setError('')
    try {
      const row=await api.post(path,body)
      if(alive.current){absorb(row);await refresh()}
      return row
    } catch(e){
      if(alive.current){await refresh();setError(e.message)}
      return null
    } finally {pending.current=false;if(alive.current)setBusy(false)}
  },[refresh,absorb])
  const active=data?.active
  useEffect(()=>{
    if(!active?.ends_at)return
    const delay=Math.max(100,Date.parse(active.ends_at)-Date.now()-offset.current+150)
    const timer=setTimeout(refresh,delay)
    return ()=>clearTimeout(timer)
  },[active?.id,active?.ends_at,refresh])
  const arrive=useCallback(()=>{
    if(active?.progress.leg)return command('/api/pet/walk/'+active.id+'/arrive',{revision:active.revision})
  },[active?.id,active?.revision,active?.progress.leg,command])
  const leg=active?.progress.leg
  useEffect(()=>{
    if(!leg)return
    const ms=Math.max(100,Date.parse(leg.arrives_at)-Date.now()-offset.current+150)
    const timer=setTimeout(()=>{if(!document.hidden)arrive()},ms)
    return ()=>clearTimeout(timer)
  },[active?.id,active?.revision,leg?.arrives_at,arrive])
  function go(place) {
    if(!active || active.progress.leg || place===active.progress.at || active.progress.visits.includes(place))return
    if(place==='casa' && !active.progress.visits.length)return
    return command('/api/pet/walk/'+active.id+'/go',{place,revision:active.revision})
  }
  return {data,active,busy,error,message,refresh,go,arrive,
    start:()=>data?.pet && command('/api/pet/walk/start',{pet_id:data.pet.id}),
    cancel:()=>active && command('/api/pet/walk/'+active.id+'/cancel',{}),
  }
}
