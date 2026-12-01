import { useEffect, useRef, useState } from 'react'
import './kitchenStage.css'

const stationNames = {
  tabua: 'Tábua', panela: 'Fogão', bancada: 'Bancada', pratos: 'Pratos',
  pia: 'Pia', lixo: 'Lixo', entrega: 'Entrega',
}

function nameOf(station, ingredients) {
  return stationNames[station.tipo] || ingredients[station.ing]?.nome || 'Estação'
}

export default function KitchenStage({ vista, agoraServidor, aoEstacao, rotulos, ajuda, telaCheia, fallback }) {
  const [mode, setMode] = useState(() => {
    try { return localStorage.getItem('casal:cozinha-vista') === '2d' ? '2d' : '3d' }
    catch { return '3d' }
  })
  const [ready, setReady] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const host = useRef(null)
  const engine = useRef(null)
  const props = useRef({})
  props.current = { vista, agoraServidor, aoEstacao, rotulos, ajuda }

  function choose(next) {
    setReady(false)
    setUnavailable(false)
    setMode(next)
    try { localStorage.setItem('casal:cozinha-vista', next) } catch { /* sessão sem storage */ }
  }

  useEffect(() => {
    if (mode !== '3d' || unavailable) return
    const element = host.current
    let active = true
    let scene
    setReady(false)
    const failed = () => { if (active) setUnavailable(true) }
    import('./kitchenScene.js').then(({ createKitchenScene }) => {
      if (!active) return
      scene = createKitchenScene(element, () => props.current, failed)
      engine.current = scene
      setReady(true)
    }).catch(failed)
    return () => {
      active = false
      scene?.dispose()
      engine.current = null
    }
  }, [mode, unavailable, vista.id, vista.largura, vista.altura])

  useEffect(() => { engine.current?.refreshLabels() }, [vista, rotulos, ajuda])

  const three = mode === '3d' && !unavailable
  return (
    <section className={'kitchen-board' + (telaCheia ? ' kitchen-board-wide' : '')} aria-label="Cozinha">
      {three && <div ref={host} className="kitchen-viewport" data-ready={ready || undefined}>
        {!ready && <span className="kitchen-loading" role="status">Preparando a cozinha…</span>}
        <div className="kitchen-pins" aria-label="Estações">
          {vista.estacoes.map(s => {
            const guide = ajuda && s.id === vista.dica?.estacao
            return <button key={s.id} type="button" className="kitchen-pin" data-station={s.id}
              data-guide={guide || undefined} hidden={!ready || (!rotulos && !guide && !s.fase)}
              onClick={e => { if (e.detail === 0) aoEstacao(s.id) }}>
              {nameOf(s, vista.ingredientes)}
              <i className="kitchen-meter" aria-hidden="true" hidden={!s.fase}><i /></i>
            </button>
          })}
        </div>
      </div>}
      {!three && fallback}
      <div className="kitchen-view-tools">
        {three && <>
          <button type="button" aria-label="Girar cozinha à esquerda" onClick={() => engine.current?.rotate(-1)}>↶</button>
          <button type="button" aria-label="Girar cozinha à direita" onClick={() => engine.current?.rotate(1)}>↷</button>
          <button type="button" onClick={() => engine.current?.reset()}>Centralizar</button>
        </>}
        <button type="button" onClick={() => choose(three ? '2d' : '3d')}>
          {three ? 'Ver de cima' : unavailable ? 'Tentar abrir a vista giratória' : 'Explorar a cozinha'}
        </button>
      </div>
    </section>
  )
}
