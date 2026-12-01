import { useCallback, useEffect, useRef, useState } from 'react'
import { api, getToken, wsUrl } from '../../api'
import { subscribe, useStore } from '../../store'
import AlbumBook from './AlbumBook'
import AlbumEditor, { copyPhoto } from './AlbumEditor'
import { useAlbumSounds } from './albumSounds'
import './album.css'

const base='/api/couple/album'

// The dedicated reader already uses this channel as its main socket.
function watchAlbumService(revalidate, invalidate) {
  if (import.meta.env.MODE === 'album-pessoal') return () => {}
  let socket, reconnect, stopped = false, delay = 1000
  function connect() {
    const token = getToken()
    if (!token || stopped) return
    const url = new URL(wsUrl(token))
    url.pathname = base + '/events'
    socket = new WebSocket(url)
    socket.onopen = () => {
      delay = 1000
      revalidate()
    }
    socket.onmessage = message => {
      if (JSON.parse(message.data).event === 'album') revalidate()
    }
    socket.onclose = () => {
      if (stopped) return
      invalidate()
      reconnect = setTimeout(connect, delay)
      delay = Math.min(30000, delay * 2)
    }
  }
  connect()
  return () => {
    stopped = true
    clearTimeout(reconnect)
    if (socket) {
      socket.onmessage = socket.onopen = socket.onclose = null
      socket.close()
    }
  }
}
export default function AdventureAlbum(props) {
  const viewer=useStore(s=>s.user?.id)
  return <ProfileAlbum key={viewer ?? 'session'} {...props}/>
}
function ProfileAlbum({ moment, consumed }) {
  const [pages,setPages]=useState([]),[detail,setDetail]=useState({}),[index,setIndex]=useState(0)
  const [open,setOpen]=useState(false),[editor,setEditor]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
  const sound=useAlbumSounds()
  const [sharing,setSharing]=useState(false)
  const [dictation,setDictation]=useState(false)
  const [retry,setRetry]=useState(0)
  const serial=useRef(0),cache=useRef({}),focusKey=useRef(null)
  const invalidate=useCallback(()=>{
    ++serial.current
    // A notification may revoke any borrowed page. Keep only the viewer's own pages.
    cache.current=Object.fromEntries(Object.entries(cache.current).filter(([,page])=>page.is_owner))
    setPages(old=>old.filter(page=>page.is_owner))
    setDetail(cache.current)
    setLoading(true)
  },[])
  const refresh=useCallback(async()=>{
    invalidate()
    const id=serial.current
    try{
      const data=await api.get(base,{cache:'no-store'})
      if(id!==serial.current)return
      cache.current=Object.fromEntries(data.pages.filter(p=>cache.current[p.key]?.revision===p.revision)
        .map(p=>[p.key,cache.current[p.key]]))
      setDetail(cache.current)
      setPages(data.pages)
      setDictation(!!data.dictation)
      const pos=data.pages.findIndex(p=>p.key===focusKey.current)
      if(pos>=0){setIndex(pos);focusKey.current=null}
      else setIndex(old=>Math.min(old,data.pages.length))
      setEditor(current=>current?.revision && !data.pages.some(p=>p.key===current.key && p.is_owner) ? null : current)
      setError('')
    }catch(e){if(id===serial.current)setError(e.message)}
    finally{if(id===serial.current)setLoading(false)}
  },[invalidate])
  useEffect(()=>{
    refresh()
    const revalidate=()=>document.hidden ? invalidate() : refresh()
    const off=import.meta.env.MODE === 'album-pessoal'
      ? subscribe('album',revalidate)
      : watchAlbumService(revalidate,invalidate)
    const offResume=subscribe('resumed',revalidate)
    const offDisconnect=subscribe('disconnected',invalidate)
    window.addEventListener('focus',revalidate)
    window.addEventListener('pagehide',invalidate)
    document.addEventListener('visibilitychange',revalidate)
    window.addEventListener('pageshow',revalidate)
    return ()=>{serial.current++;off();offResume();offDisconnect();window.removeEventListener('focus',revalidate)
      window.removeEventListener('pagehide',invalidate);window.removeEventListener('pageshow',revalidate)
      document.removeEventListener('visibilitychange',revalidate)}
  },[refresh,invalidate])
  useEffect(()=>{
    const generation=serial.current
    let active=true
    const nearby=pages.slice(Math.max(0,index-3),index+4).filter(p=>cache.current[p.key]?.revision!==p.revision)
    if(!nearby.length)return
    Promise.all(nearby.map(async p=>[p.key,await api.get(base+'/'+p.key,{cache:'no-store'})])).then(entries=>{
      if(active && serial.current===generation && entries.length){cache.current={...cache.current,...Object.fromEntries(entries)};setDetail(cache.current)}
    }).catch(e=>{if(active && serial.current===generation)setError(e.message)})
    return ()=>{active=false}
  },[pages,index,retry])
  useEffect(()=>{
    if(!moment)return
    let active=true
    async function importMoment() {
      try{
        const photos=moment.media?[{id:crypto.randomUUID(),url:moment.media,file:await copyPhoto(moment.media)}]:[]
        if(active){setOpen(true);setEditor({body:moment.caption || '',day:moment.happened_on || moment.created_at.slice(0,10),photos});consumed()}
      }catch(e){if(active){setError(e.message);consumed()}}
    }
    importMoment()
    return ()=>{active=false}
  },[moment,consumed])
  function saved(page) {
    cache.current={...cache.current,[page.key]:page};setDetail(cache.current)
    focusKey.current=page.key
    setPages(old=>old.some(p=>p.key===page.key)?old.map(p=>p.key===page.key?page:p):[...old,page])
    setEditor(null);setOpen(true);refresh()
  }
  async function changeAccess(page) {
    if(sharing || !page.is_owner)return
    setSharing(true)
    setError('')
    try {
      const confirmed=await api.put(base+'/'+page.key+'/sharing',{revision:page.revision,shared:!page.shared})
      cache.current={...cache.current,[confirmed.key]:confirmed}
      setDetail(cache.current)
      setPages(old=>old.map(p=>p.key===confirmed.key?confirmed:p))
      await refresh()
    } catch(e) {
      await refresh()
      setError(e.message)
    } finally {setSharing(false)}
  }
  return <div className="adventure-album" data-album-audio>
    {error && <div role="alert" className="ab-error">{error} <button onClick={()=>{refresh();setRetry(n=>n+1)}}>Tentar novamente</button></div>}
    <AlbumBook {...{pages,detail,index,setIndex,open,setOpen,loading,sharing}} onSharing={changeAccess}
      sound={sound} onAdd={()=>{sound.play('tool');setEditor({})}} onEdit={page=>{sound.play('tool');setEditor(page)}}/>
    {editor && <AlbumEditor sound={sound} dictation={dictation} initial={editor} number={editor.key?pages.findIndex(p=>p.key===editor.key)+1:pages.length+1}
      close={()=>setEditor(null)} onSaved={saved}/>}
  </div>
}
