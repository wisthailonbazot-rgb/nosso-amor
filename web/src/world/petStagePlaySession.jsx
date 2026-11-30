import {useEffect,useRef,useState} from 'react'
import {api} from '../api'
import {subscribe} from '../store'
import {createBallGame} from './petStageBall'

const ROOT='/api/pet/play-session'
const blank={game:null,run:null,busy:'',error:'',feedback:'',phase:'ready',paused:false,returns:0}
function remembered(id,value) {
  try {
    const key='casal.pet.busca.pendente.'+id
    if(value===null) localStorage.removeItem(key)
    else if(value===undefined) return Number(localStorage.getItem(key)) || 0
    else localStorage.setItem(key,String(value))
  } catch { /* O jogo funciona sem armazenamento local. */ }
  return 0
}
function resultText(run) {
  const effect=run.applied || {}
  return ['Brincadeira concluída.',effect.happiness?`Alegria +${effect.happiness}.`:'',
    effect.energy?`Energia ${effect.energy}.`:''].filter(Boolean).join(' ')
}

export function usePetStagePlay(pet,receivePet,sceneAudio) {
  const latest=useRef(null), controls=useRef(null)
  latest.current={pet,receivePet}
  const id=pet?.chosen?pet.id:null
  const [view,setView]=useState(blank)
  useEffect(()=>{
    setView(blank)
    if(!id) return
    let live=true, run=null, game=null, busy='', error='', feedback='', version=0
    let finishTimer=0, expiryTimer=0, readyTime=0, lastPhase='', pendingReturn=0, finishHere=false
    const ended=new Set()
    const confirmed=()=>run?.progress?.returns || 0
    function paint() {
      if(live) setView({id,game,run,busy,error,feedback,pendingReturn,finishHere,phase:game?.phase || 'ready',
        returns:confirmed(),paused:!!game?.paused})
    }
    function clearRun() {
      if(game)sceneAudio?.current?.stop()
      clearTimeout(expiryTimer);clearTimeout(finishTimer)
      finishTimer=0
      if(run) remembered(run.id,null)
      run=null;game=null;lastPhase='';pendingReturn=0;finishHere=false
    }
    function finishWhenReady() {
      if(!finishHere || !game || game.paused || confirmed()!==3 || busy || finishTimer) return
      finishTimer=setTimeout(()=>{
        finishTimer=0
        mutate('finish')
      },Math.max(0,readyTime-performance.now())+125)
    }
    function report() {
      if(!live || !run || !game) return
      if(game.paused)sceneAudio?.current?.stop()
      const audible=!game.paused && !document.hidden && latest.current.pet?.id===id &&
        (!sceneAudio || sceneAudio.current?.canPlay())
      if(audible && game.phase==='chase' && lastPhase!=='chase' && ['fly','glide'].includes(game.profile.mode))
        sceneAudio?.current?.play(latest.current.pet.species,'asas')
      if(audible && game.phase==='touch' && lastPhase!=='touch'){
        window.casalSound?.('pet',latest.current.pet.species+':feliz',{volume:0.55})
        sceneAudio?.current?.play(latest.current.pet.species,'bola')
      }
      lastPhase=game.phase
      if(game.phase==='ready' && game.returns>confirmed() && !pendingReturn) {
        pendingReturn=confirmed()+1
        if(pendingReturn===3) finishHere=true
        remembered(run.id,pendingReturn)
        game.lock(true)
        commitReturn(false)
      }
      paint()
      finishWhenReady()
    }
    function accept(next,resume=false,newlyStarted=false) {
      if(!next) {clearRun();paint();return}
      if(next.pet_id!==id || next.kind!=='fetch') return
      if(next.status!=='active') {
        ended.add(next.id)
        if(run && run.id!==next.id) return
        feedback=next.status==='completed'?resultText(next):next.status==='expired'?'A sessão expirou.':'Brincadeira cancelada.'
        error=''
        clearRun();paint();return
      }
      if(ended.has(next.id)) return
      if(run?.id!==next.id) {
        clearRun()
        run=next
        const minimum=1000*(next.min_seconds || 6)
        const wait=newlyStarted?minimum:Math.max(0,Math.min(minimum,Date.parse(next.ready_at)-Date.now()))
        readyTime=performance.now()+(Number.isFinite(wait)?wait:minimum)
        game=createBallGame(latest.current.pet,{returns:confirmed(),paused:!resume,onChange:report})
        const saved=remembered(next.id)
        pendingReturn=saved===confirmed()+1 && saved<=3?saved:0
        finishHere=pendingReturn===3
        const expires=Date.parse(next.ends_at)-Date.now()
        expiryTimer=setTimeout(refresh,Math.max(1000,Number.isFinite(expires)?expires+250:1800000))
      } else if(next.revision>=run.revision) {
        run=next
      }
      game.acceptReturns(confirmed())
      if(newlyStarted && confirmed()===0)
        readyTime=Math.max(readyTime,performance.now()+(next.min_seconds || 6)*1000)
      if(pendingReturn && confirmed()>=pendingReturn) {
        pendingReturn=0;error=''
        remembered(next.id,null)
      }
      game.lock(!!pendingReturn)
      if(resume && game.paused) game.pause(false)
      paint()
      finishWhenReady()
    }
    async function refresh() {
      const stamp=++version
      try {
        const result=await api.get(ROOT+'?pet_id='+id)
        if(!live || stamp!==version || busy) return
        const wasActive=!!run
        accept(result.active)
        if(wasActive && !result.active) {feedback='A sessão terminou.';paint()}
      } catch(e) {
        if(live && stamp===version && !busy) {error=e.message;paint()}
      }
    }
    // A perda da resposta pode acontecer depois do commit. Guardamos o ordinal
    // da jogada e conferimos o GET antes de repetir exatamente aquele retorno.
    async function commitReturn(checkFirst) {
      if(!run || !pendingReturn || busy) return
      const sessionId=run.id, ordinal=pendingReturn
      busy='return';error='';version++;paint()
      try {
        if(checkFirst) {
          const {active}=await api.get(ROOT+'?pet_id='+id)
          if(!live || run?.id!==sessionId) return
          accept(active)
        }
        if(!live || run?.id!==sessionId || confirmed()>=ordinal) return
        const result=await api.post(ROOT+'/'+sessionId+'/return',{returns:ordinal})
        if(live && run?.id===sessionId) accept(result)
      } catch(e) {
        if(live && run?.id===sessionId && confirmed()<ordinal) error=e.message
      } finally {
        if(live) {busy='';paint();finishWhenReady()}
      }
    }
    async function mutate(verb) {
      if(!live || busy || (verb!=='start' && !run)) return
      if(verb==='finish' && (confirmed()!==3 || game.paused)) return
      const sessionId=run?.id
      busy=verb;error='';feedback='';version++;paint()
      try {
        const response=await api.post(verb==='start'?ROOT+'/start':ROOT+'/'+sessionId+'/'+verb,
          verb==='start'?{pet_id:id}:verb==='finish'?{returns:3}:undefined)
        if(!live) return
        if(response.pet?.id===id) latest.current.receivePet(response.pet)
        accept(response,verb==='start',verb==='start')
      } catch(e) {
        if(!live) return
        error=e.message
        if(verb==='finish') game?.pause(true)
      } finally {
        if(live) {
          busy='';paint()
          if(error) refresh()
          else finishWhenReady()
        }
      }
    }
    const off=subscribe('pet_recreation',next=>{
      if(next?.kind!=='fetch' || next.pet_id!==id) return
      version++
      accept(next)
    })
    let away=false
    function leave() {
      away=true
      game?.pause(true)
    }
    function foreground() {
      if(!away || document.hidden) return
      away=false
      refresh()
    }
    function visibility() {
      if(document.hidden) leave()
      else foreground()
    }
    const resume=subscribe('resumed',refresh)
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('blur',leave)
    window.addEventListener('pagehide',leave)
    window.addEventListener('focus',foreground)
    window.addEventListener('pageshow',foreground)
    controls.current={start:()=>mutate('start'),cancel:()=>mutate('cancel'),check:()=>commitReturn(true),
      finish:()=>{
        if(!game || confirmed()!==3 || busy) return
        finishHere=true;game.pause(false);paint();finishWhenReady()
      },toggle:()=>{
      if(!game || busy) return
      error=''
      clearTimeout(finishTimer);finishTimer=0
      if(game.paused && confirmed()===3) finishHere=true
      game.pause(!game.paused)
    }}
    refresh()
    return ()=>{
      live=false;controls.current=null
      clearTimeout(expiryTimer);clearTimeout(finishTimer)
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('blur',leave)
      window.removeEventListener('pagehide',leave)
      window.removeEventListener('focus',foreground)
      window.removeEventListener('pageshow',foreground)
      off();resume()
    }
  },[id])
  return {...(view.id===id?view:blank),controls:controls.current}
}

export function PetStagePlayControls({play}) {
  const {game,busy,error,feedback,controls}=play
  const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const canThrow=game && !play.paused && !play.pendingReturn && play.phase==='ready' && play.returns<3 && !busy
  const hint=!game?'':play.pendingReturn ? (busy?'Confirmando retorno…':`O retorno ${play.pendingReturn} aguarda confirmação.`) :
    play.paused?'Brincadeira pausada.':play.returns>=3?(play.finishHere?'Concluindo os três retornos…':'Três retornos confirmados.'):
    play.phase==='ready'?'Toque no chão ou arraste para lançar.':play.phase==='chase'?'Seguindo a bola…':
    play.phase==='touch'?game.profile.contact+'.':'A bola está voltando.'
  return <section className="pet-fetch-control" aria-label="Rolar bolinha">
    {!game?<button type="button" className="pet-fetch-start" disabled={!!busy || !controls}
      onClick={()=>controls?.start()}>Rolar bolinha</button>:<>
      <div className="pet-fetch-score"><strong>Rolar bolinha</strong><span>{play.returns}/3 retornos</span></div>
      <p className="pet-fetch-hint" role="status">{hint}</p>
      {play.pendingReturn>0 && !busy && <button type="button" onClick={()=>controls?.check()}>Conferir retorno</button>}
      {play.returns===3 && !play.finishHere && !play.paused && <button type="button" disabled={!!busy}
        onClick={()=>controls?.finish()}>Concluir brincadeira</button>}
      <div className="pet-fetch-buttons">
        <button type="button" disabled={!canThrow} onClick={()=>game.preset(false,reduced())}>Jogar perto</button>
        <button type="button" disabled={!canThrow} onClick={()=>game.preset(true,reduced())}>Jogar longe</button>
        <button type="button" disabled={!!busy} onClick={()=>controls?.toggle()}>{play.paused?'Retomar':'Pausar'}</button>
        <button type="button" disabled={!!busy} onClick={()=>controls?.cancel()}>Cancelar</button>
      </div>
    </>}
    {(error || feedback) && <p role="status" className="pet-fetch-hint">{error || feedback}</p>}
  </section>
}
