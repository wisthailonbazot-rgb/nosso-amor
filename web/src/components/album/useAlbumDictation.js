import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { prepareIOSAudioContext, createPcmRecorder } from '../../lib/audioRecorder'
import { pedirMicrofone } from '../../lib/microfone'

export function useAlbumDictation(sound, append, report) {
  const [phase,setPhase]=useState('idle')
  const current=useRef(null)
  const callbacks=useRef({})
  callbacks.current={append,report}

  function release(session){
    clearTimeout(session.timer)
    session.abort.abort()
    session.stream?.getTracks().forEach(track=>track.stop())
    session.capture?.cancel().catch(()=>{})
    if(session.prepared?.state!=='closed')session.prepared?.close().catch(()=>{})
  }
  function cancel(){
    const s=current.current
    if(!s)return
    current.current=null
    release(s)
    sound.setRecording(false)
    setPhase('idle')
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)cancel()}
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',cancel)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',cancel)
      const s=current.current
      current.current=null
      if(s){release(s);sound.setRecording(false)}
    }
  },[sound])

  async function finish(){
    const s=current.current
    if(!s?.capture || s.stopping)return
    s.stopping=true
    clearTimeout(s.timer)
    setPhase('transcribing')
    try{
      const {blob,ext}=await s.capture.stop()
      s.capture=null
      if(s!==current.current)return
      sound.setRecording(false)
      sound.play('finish')
      const form=new FormData()
      form.append('file',blob,'ditado.'+ext)
      const result=await api.post('/api/couple/album/dictation',form,{signal:s.abort.signal,timeoutMs:120000})
      if(current.current===s)callbacks.current.append(result.text)
    }catch{if(current.current===s)callbacks.current.report('Não consegui transformar o áudio em texto. Tente ditar de novo.')}
    finally{if(current.current===s)cancel()}
  }
  async function start(){
    if(current.current)return
    const s={abort:new AbortController()}
    current.current=s
    sound.setRecording(true)
    setPhase('requesting')
    try{
      s.prepared=prepareIOSAudioContext()
      const mic=await pedirMicrofone()
      if(!mic.ok){
        if(current.current===s){
          callbacks.current.report('Permita o uso do microfone para ditar.')
          cancel()
        }
        return
      }
      s.stream=mic.stream
      if(s!==current.current){release(s);return}
      const tracks=s.stream.getAudioTracks()
      for(const track of tracks)track.enabled=false
      await sound.beforeRecording(s.abort.signal)
      if(s!==current.current)return
      if(document.hidden){cancel();return}
      // Own the context even if resume() stalls, so cancellation can close it.
      const Audio=window.AudioContext || window.webkitAudioContext
      if(!s.prepared && Audio)s.prepared=new Audio()
      s.timer=setTimeout(()=>{
        if(s===current.current){
          callbacks.current.report('O gravador não iniciou. Tente ditar novamente.')
          cancel()
        }
      },1500)
      s.capture=await createPcmRecorder(s.stream,s.prepared)
      if(s!==current.current){release(s);return}
      clearTimeout(s.timer)
      for(const track of tracks)track.enabled=true
      setPhase('recording')
      s.timer=setTimeout(finish,45000)
    }catch{
      if(current.current===s){callbacks.current.report('Não consegui iniciar a gravação. Tente de novo.');cancel()}
    }
  }
  return {phase,start,finish,cancel}
}
