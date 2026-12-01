import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon'
import { PetStageFallback } from './petStageFallback'
import PetStageFetch2D from './petStageFetch2D'
import './petStage.css'

export default function PetStage3D(props) {
  const canvas = useRef(null)
  const latest = useRef(props)
  const engine = useRef(null)
  const [mode,setMode] = useState('loading')
  const [attempt,setAttempt] = useState(0)
  const [close,setClose] = useState(false)
  const canvasId=useId()

  useLayoutEffect(() => {
    latest.current = {...props,closeCamera:close && !props.playGame}
    if(close && props.playGame) setClose(false)
  })
  const game=props.playGame
  useLayoutEffect(() => {
    if(mode==='webgl') engine.current?.refresh()
  },[mode,props.pet,game,game?.phase,game?.paused,game?.returns,close])

  useEffect(() => {
    const element = canvas.current
    const lifetime = new AbortController()
    let alive = true
    const fail = () => {
      if (!alive) return
      alive = false
      lifetime.abort()
      engine.current?.dispose()
      engine.current = null
      setMode('fallback')
    }
    const lost = event => {
      event.preventDefault()
      fail()
    }
    element.addEventListener('webglcontextlost',lost)
    import('./petStageScene').then(async ({mountPetStage}) => {
      if (!alive) return
      const stage = await mountPetStage(element, () => latest.current, fail, lifetime.signal)
      if (!alive || !stage) return
      engine.current = stage
      setMode('webgl')
    }).catch(fail)
    return () => {
      alive = false
      element.removeEventListener('webglcontextlost',lost)
      lifetime.abort()
      engine.current?.dispose()
      engine.current = null
    }
  },[attempt])

  function retry() {
    setMode('loading')
    setAttempt(previous => previous + 1)
  }

  const label = props.playGame
    ? `Brincadeira de buscar com ${props.pet.name}. Toque no chão, arraste para lançar ou use os botões Jogar perto e Jogar longe.`
    : `Jardim de ${props.pet.name}. Toque no animal para interagir ou no chão para chamar. Arraste o fundo para girar a vista.`
  return <div className="pet-garden-view" data-renderer={mode}>
    <div className="pet-garden-toolbar">
      {props.children}
      {mode==='fallback' &&
        <button type="button" className="pet-garden-lens" onClick={retry}>
          <Icon name="inspect" size={15} />Tentar abrir a vista giratória
        </button>}
      {mode==='webgl' && !props.playGame &&
        <button type="button" className="pet-garden-lens" aria-controls={canvasId} onClick={()=>setClose(!close)}>
          <Icon name={close?'paw':'inspect'} size={15} />
          {close?'Ver corpo inteiro':'Ver de perto'}
        </button>}
    </div>
    <div className="pet-garden-picture">
      {mode !== 'fallback' && <canvas id={canvasId} ref={canvas} className="pet-garden-gl" role="img" aria-label={label} />}
      {mode !== 'webgl' && (props.playGame && !props.pet.action && !props.pet.prop
        ? <PetStageFetch2D pet={props.pet} game={props.playGame} arrastando={props.arrastando} />
        : <PetStageFallback {...props} />)}
    </div>
  </div>
}
