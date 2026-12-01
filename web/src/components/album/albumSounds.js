import { useEffect, useMemo } from 'react'
import { audioCtx } from '../../sound'
import { aoMudarMudo, estaMudo } from '../../jogoAudio'
import url from './foley.mp3?url'

// Offset, audible length (seconds), gain. The sprite has two-second slots.
const clips = {
  cover: [0,.138,.49], shut: [2,.173,.43], rustle: [4.22,.39,.40], flip: [6,.338,.42],
  photo: [8,.19,.39], land: [10,.167,.35], tool: [12,.182,.29],
  pencil: [14,1.281,.30], rubber: [16,1.063,.31],
}
const cues = {
  leaf:['rustle','flip'], remove:['rustle'], save:['land'], record:['cover'], finish:['tool'],
  write:['pencil'], draw:['pencil'], erase:['rubber'], undo:['rubber'],
}

function albumMixer() {
  let alive=false, blocked=false, encoded, decoding, buffer, voice, context, take=0
  function stop() {
    if(!voice)return
    const {source,gain,onQuiet}=voice
    voice=null
    gain.disconnect()
    source.stop()
    onQuiet?.()
  }
  function stopPen() {
    if(voice?.pen)stop()
  }
  function prepare() {
    if(!alive || estaMudo())return
    encoded ??= fetch(url).then(r=>{
      if(!r.ok)throw Error('Áudio indisponível')
      return r.arrayBuffer()
    }).catch(()=>{encoded=null;return null})
    const ctx=audioCtx()
    if(!ctx)return
    if(context!==ctx){
      context?.removeEventListener('statechange',stateChanged)
      context=ctx
      ctx.addEventListener('statechange',stateChanged)
    }
    if(buffer || decoding)return
    decoding=encoded.then(data=>data && ctx.decodeAudioData(data.slice(0)))
      .then(result=>{buffer=result}).catch(()=>{}).finally(()=>{decoding=null})
  }
  function stateChanged() {
    if(context?.state!=='running')stop()
  }
  function play(cue,strength=1) {
    if(!alive || (blocked && cue!=='record') || estaMudo() || document.hidden || !document.hasFocus())return
    if(!buffer){prepare();return}
    const ctx=audioCtx()
    if(ctx?.state!=='running')return
    const pen=['draw','write','erase'].includes(cue)
    // Rapid contacts share the short grain already playing. A different action takes over.
    if(voice?.cue===cue && pen && ctx.currentTime<voice.end)return
    stop()
    const choices=cues[cue]
    const [base,length,level]=clips[choices ? choices[take % choices.length] : cue]
    if(cue==='leaf')take++
    const duration=pen ? .085 : cue==='record' ? .1 : cue==='leaf' ? .13 : cue==='undo' ? .22 : length
    const offset=base+(pen || cue==='undo' ? Math.random()*(length-duration) : 0)
    const source=ctx.createBufferSource(),gain=ctx.createGain()
    const now=ctx.currentTime,end=now+duration
    source.buffer=buffer
    gain.gain.setValueAtTime(0,now)
    gain.gain.linearRampToValueAtTime(level*strength,now+.005)
    gain.gain.setValueAtTime(level*strength,end-.015)
    gain.gain.linearRampToValueAtTime(0,end)
    source.connect(gain).connect(ctx.destination)
    const playing={cue,source,gain,pen,end}
    voice=playing
    source.onended=()=>{
      if(voice===playing){
        voice=null
        playing.onQuiet?.()
      }
      source.disconnect()
      gain.disconnect()
    }
    source.start(now,offset,duration)
    return playing
  }
  function beforeRecording(signal){
    const ctx=audioCtx()
    if(signal.aborted || !blocked || !buffer || ctx?.state!=='running')return
    // Account for samples already handed to the output device before opening the mic.
    const drainMs=Math.ceil(1000*((ctx.baseLatency || 0)+(ctx.outputLatency || 0)))+20
    const budgetMs=400
    if(drainMs+100>budgetMs)return
    const notice=play('record')
    if(!notice)return
    return new Promise(resolve=>{
      let timer
      function done(){
        clearTimeout(timer)
        signal.removeEventListener('abort',abort)
        resolve()
      }
      function interrupt(){
        if(voice===notice)stop()
      }
      function abort(){
        interrupt()
        done()
      }
      notice.onQuiet=()=>{
        clearTimeout(timer)
        timer=setTimeout(done,drainMs)
      }
      signal.addEventListener('abort',abort,{once:true})
      // Some interrupted contexts never dispatch ended. Cut the source before draining.
      timer=setTimeout(interrupt,budgetMs-drainMs)
    })
  }
  function mount(){
    alive=true
    prepare()
    const mute=()=>{if(estaMudo())stop();else prepare()}
    const hide=()=>{if(document.hidden)stop()}
    const off=aoMudarMudo(mute)
    const gestures=['pointerdown','pointerup','keydown','click']
    for(const type of gestures)window.addEventListener(type,prepare,true)
    window.addEventListener('storage',mute)
    window.addEventListener('pagehide',stop)
    window.addEventListener('blur',stop)
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      alive=false
      stop()
      off()
      for(const type of gestures)window.removeEventListener(type,prepare,true)
      context?.removeEventListener('statechange',stateChanged)
      context=null
      window.removeEventListener('storage',mute)
      window.removeEventListener('pagehide',stop)
      window.removeEventListener('blur',stop)
      document.removeEventListener('visibilitychange',hide)
    }
  }
  function setRecording(value){
    blocked=value
    if(value)stop()
  }
  return {mount,play,stop,stopPen,setRecording,beforeRecording}
}

export function useAlbumSounds(){
  const sound=useMemo(albumMixer,[])
  useEffect(sound.mount,[sound])
  return sound
}
