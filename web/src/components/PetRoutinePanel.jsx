import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { subscribe } from '../store'
import Icon from './Icon'
import ItemPreview from './ItemPreview'
import './pet-routine-panel.css'

const ROOT = '/api/pet/routines'
const STAT = { happiness: 'alegria', energy: 'energia', hunger: 'saciedade' }
const SYMBOL = { company: 'heart', rest: 'home', train: 'game', forage: 'flower' }
const TABS = { company: 'Companhia', rest: 'Descanso', train: 'Treino', forage: 'Jardim' }

function effects(changes) {
  return Object.entries(changes || {}).map(([key, value]) =>
    `${value > 0 ? '+' : '−'}${Math.abs(value)} ${STAT[key] || key}`).join(' · ')
}

function targetKey(t) {
  return `${t.item_code || 'floor'}/${t.col}/${t.row}`
}

function RoutineClock({ run, serverClock, busy, onFinish, onCancel }) {
  const [tick, setTick] = useState(() => performance.now())
  useEffect(() => {
    const timer = setInterval(() => setTick(performance.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const now = serverClock.time + Math.max(0, tick - serverClock.received)
  const end = Date.parse(run.ends_at)
  const duration = end - Date.parse(run.started_at)
  const seconds = Math.max(0, Math.ceil((end - now) / 1000))
  return <div className="pr-clock">
    <progress aria-label="Tempo da atividade" value={Math.min(duration, Math.max(0, duration - end + now))} max={duration}/>
    <button type="button" className="pr-primary" disabled={busy || seconds > 0} onClick={onFinish}>
      {seconds > 0 ? `Em andamento · ${seconds} s` : 'Concluir atividade'}
    </button>
    <button type="button" className="pr-cancel" disabled={busy} onClick={onCancel}>Encerrar sem bônus</button>
  </div>
}

function Bond({ progress, name }) {
  const { achieved, distinct, goal, bond } = progress
  return <div className={'pr-bond' + (achieved ? ' pr-achieved' : '')}>
    <div className="pr-bond-top"><span><Icon name="heart" size={16}/> Vínculo com {name}</span><strong>{bond} pts</strong></div>
    <div className="pr-marks" aria-hidden="true">{Array.from({ length: goal }, (_, i) =>
      <i key={i} className={i < distinct ? 'pr-filled' : ''}/>)}</div>
    <small>{achieved ? 'Conquista desbloqueada · Companhia de casa' :
      `${distinct} de ${goal} rotinas diferentes para ganhar “Companhia de casa”.`}</small>
  </div>
}

function Panel({roomCode,onActivity,focusItem}) {
  const primary=useRef(null),handledItem=useRef(null)
  const [petId, setPetId] = useState(null)
  const [state, setState] = useState(null)
  const [chosen, setChosen] = useState('')
  const [place, setPlace] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [readError, setReadError] = useState('')
  const [notice, setNotice] = useState('')
  const serial = useRef(0)
  const alive = useRef(true)
  const sending = useRef(false)
  const callback = useRef(onActivity)
  callback.current = onActivity
  const seen = useRef(new Map())
  const report = useCallback(run => {
    if (roomCode && run.room_code !== roomCode) return
    const previous = seen.current.get(run.id)
    if (previous === run.status || (previous && previous !== 'active')) return
    if (seen.current.size > 64) seen.current.delete(seen.current.keys().next().value)
    seen.current.set(run.id, run.status)
    callback.current?.(run)
  }, [roomCode])

  const load = useCallback(async () => {
    const request = ++serial.current
    const params = new URLSearchParams()
    if (roomCode) params.set('room_code', roomCode)
    if (petId) params.set('pet_id', petId)
    try {
      const data = await api.get(ROOT + '?' + params)
      if (!alive.current || request !== serial.current) return
      if (roomCode && petId && !data.pets.some(p => p.id === petId && p.room_code === roomCode)) {
        setPetId(null)
        return
      }
      data.serverClock = { time: Date.parse(data.server_now), received: performance.now() }
      setState(data)
      setReadError('')
      for (const run of data.active) report(run)
      // Se o socket caiu durante o fim, a cena também precisa sair da pose.
      if (data.latest && seen.current.get(data.latest.id) === 'active') report(data.latest)
    } catch (e) {
      if (!alive.current || request !== serial.current) return
      if (petId && e.status === 404) setPetId(null)
      setReadError(e.message)
    }
  }, [roomCode, petId, report])

  useEffect(() => {
    alive.current = true
    load()
    const off = [
      subscribe('pet_routine', run => {
        if (roomCode && run.room_code !== roomCode && run.pet_id !== petId) return
        report(run)
        load()
      }),
      ...['house', 'pet', 'inventory', 'resumed'].map(event => subscribe(event, load)),
    ]
    const onFocus = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onFocus)
    // Recupera inclusive um início perdido com o servidor em outro processo.
    const timer = setInterval(onFocus, 15000)
    return () => {
      alive.current = false
      serial.current++
      off.forEach(unsubscribe => unsubscribe())
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [load, petId, report, roomCode])

  async function send(path, payload, isCorner = false) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await api.post(ROOT + path, payload)
      if (!alive.current) return
      if (isCorner) {
        setChosen(payload.action)
        setNotice('Cantinho montado. As peças já estão no cômodo.')
      } else {
        report(result)
      }
    } catch (e) {
      if (alive.current) setError(e.message)
    } finally {
      if (alive.current) {
        await load()
        if (alive.current) setBusy(false)
      }
      sending.current = false
    }
  }

  useEffect(()=>{
    if(!state || state.current || !focusItem || focusItem===handledItem.current || focusItem.roomCode!==state.room.code)return
    for(const option of state.options){
      const target=option.targets.find(t=>t.item_code===focusItem.code && t.col===focusItem.col && t.row===focusItem.row)
      if(!target)continue
      handledItem.current=focusItem
      setChosen(option.action);setPlace(targetKey(target));setNotice('')
      primary.current?.focus({preventScroll:true})
      primary.current?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
      break
    }
  },[state,focusItem])

  if (!state) return <section className="pr-panel pr-wait" aria-label="Rotinas do bichinho">
    {readError ? <><span role="alert">{readError}</span><button type="button" onClick={load}>Tentar novamente</button></> :
      <span role="status">Buscando os cantinhos…</span>}
  </section>

  const { room, pets, options, current, progress, latest } = state
  const residents = roomCode ? pets.filter(p => p.room_code === roomCode) : pets
  const pet = residents.find(p => p.id === state.pet_id)
  const available = options.filter(o => o.targets.length)
  const option = options.find(o => o.action === current?.action) ||
    available.find(o => o.action === chosen) || available.find(o => o.action !== 'company') || available[0]
  const target = option?.targets.find(t => targetKey(t) === place) || option?.targets[0]
  const builds = options.filter(o => o.pieces.length)
  const missing = options.filter(o => !o.targets.length && !o.pieces.length && o.action !== current?.action)
  const preview = !current && target?.preview ? { category: 'house', metadata: target.preview } :
    { category: 'pet', subcategory: 'especie', metadata: { species: pet?.species } }
  const latestText = latest?.status === 'interrupted' ? 'Atividade encerrada sem bônus.' :
    latest && `Atividade concluída · +${latest.effect.bond} de vínculo${effects(latest.effect.applied) ? ' · ' + effects(latest.effect.applied) : ''}`

  return <section className="pr-panel" aria-label="Rotinas do bichinho">
    <header className="pr-head">
      <div><span className="pr-room"><Icon name="home" size={14}/>{room.name}</span><h3>Cantinho do pet</h3></div>
      {residents.length > 1 ? <select aria-label="Escolher bichinho" value={state.pet_id || ''} disabled={busy}
        onChange={e => { setPetId(Number(e.target.value)); setState(null); setChosen(''); setPlace(''); setNotice(''); setError('') }}>
        {residents.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select> : pet && <span className="pr-pet"><Icon name="paw" size={15}/>{pet.name}</span>}
    </header>
    {!room.unlocked ? <p className="pr-info">Desbloqueie este cômodo para montar um cantinho.</p> : <>
      {!pet && <p className="pr-info">{pets.length ? 'Traga um bichinho para este cômodo para começar.' : 'Adote um bichinho para começar as rotinas da casa.'}</p>}
      {pet && option && <>
        {!current && available.length > 1 && <div className="pr-tabs" role="group" aria-label="Escolher atividade">
          {available.map(o => <button type="button" key={o.action} aria-pressed={o.action === option.action}
            onClick={() => { setChosen(o.action); setPlace(''); setNotice('') }}><Icon name={SYMBOL[o.action]} size={15}/>{TABS[o.action]}</button>)}
        </div>}
        <div className={'pr-scene pr-' + option.action}>
          <div className="pr-mini" aria-hidden="true"><ItemPreview item={preview} scale={1}/></div>
          <div><h4>{option.title}</h4>
            {current ? <p>Com {pet.name} · {current.room_code === room.code ? room.name : current.room_code}</p> :
              <p>{target?.name} · {option.duration} s</p>}
            <small>{effects(option.effect)}{(current?.companion || (!current && target?.companion)) && ' · +2 alegria pelo cantinho'}</small>
          </div>
        </div>
        {current ? <RoutineClock key={current.id} run={current} serverClock={state.serverClock} busy={busy}
          onFinish={() => send('/' + current.id + '/complete')} onCancel={() => send('/' + current.id + '/cancel')}/> : <>
          {option.targets.length > 1 && <label className="pr-place">Escolha o móvel
            <select value={targetKey(target)} onChange={e => setPlace(e.target.value)}>
              {option.targets.map(t => <option key={targetKey(t)} value={targetKey(t)}>{t.name} · coluna {t.col + 1}, linha {t.row + 1}</option>)}
            </select></label>}
          <button type="button" ref={primary} className="pr-primary" disabled={busy || !target}
            onClick={() => send('/start', { pet_id: pet.id, room_code: room.code, action: option.action,
              item_code: target.item_code, col: target.col, row: target.row })}>
            {busy ? 'Salvando…' : `Começar com ${pet.name}`}
          </button>
        </>}
      </>}
      {state.active.filter(run => !pets.some(p => p.id === run.pet_id && p.room_code === room.code)).map(run =>
        <div className="pr-orphan" key={run.id}>O bichinho saiu do cômodo.
          <button type="button" disabled={busy} onClick={() => send('/' + run.id + '/cancel')}>Encerrar sem bônus</button>
        </div>)}
      {builds.map(o => <div className="pr-build" key={o.action}>
        <div><strong>{TABS[o.action]}</strong><small>{o.move_from ?
          `Reposicionar ${o.piece_names[0].toLowerCase()} neste cômodo para ganhar +2 de alegria.` :
          o.piece_names.join(' + ') + ' do inventário'}</small></div>
        <button type="button" disabled={busy || !!current} onClick={() => send('/corner',
          { room_code: room.code, revision: room.revision, action: o.action, pieces: o.pieces, move_from: o.move_from }, true)}>Montar cantinho</button>
      </div>)}
      {missing.length > 0 && <details className="pr-more"><summary>Como liberar outras rotinas ({missing.length})</summary>
        {missing.map(o => <div key={o.action}><Icon name={SYMBOL[o.action]} size={18}/><p><strong>{o.title}</strong> {o.requirement}</p></div>)}
      </details>}
    </>}
    {pet && <Bond progress={progress} name={pet.name}/>}
    {(notice || latestText) && <p className="pr-feedback" role="status">{notice || latestText}</p>}
    {(error || readError) && <p className="pr-error" role="alert">{error || readError}</p>}
  </section>
}

export default function PetRoutinePanel({roomCode,onActivity,focusItem}) {
  return <Panel key={roomCode || ''} roomCode={roomCode} onActivity={onActivity} focusItem={focusItem}/>
}
