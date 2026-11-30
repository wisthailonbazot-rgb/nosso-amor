import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Link } from 'react-router-dom'

import { api } from '../api'
import { DIRECOES_DE_PAREDE, NA_PAREDE } from '../render/furniture'
import HouseLotCanvas from '../render/HouseLotCanvas'
import { roomDoorCells } from '../render/housePlan'
import ItemPreview from '../components/ItemPreview'
import Icon from '../components/Icon'
import { subscribe, useStore } from '../store'

function fits(item, col, row, room, others, reserved=new Set()) {
  const { w, d } = item
  if (col < 0 || row < 0 || col + w > room.w || row + d > room.h) return false
  const dirty = new Set(room.mess.map((m) => `${m.col}:${m.row}`))
  for (let r=row;r<row+d;r++) for(let c=col;c<col+w;c++) {
    if (dirty.has(`${c}:${r}`) || reserved.has(`${c}:${r}`)) return false
    if (others.some((o) => c >= o.col && c < o.col + o.w && r >= o.row && r < o.row + o.d)) return false
  }
  return true
}

export default function House() {
  const setBalance = useStore((s) => s.setBalance)
  const [data, setData] = useState(null)
  const [roomCode, setRoomCode] = useState('sala')
  const [edit, setEdit] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [hover, setHover] = useState(null)
  const [status, setStatus] = useState(null)
  const [saving, setSaving] = useState(false)
  const [reaction, setReaction] = useState(null)
  const reactionTimeout = useRef(null)
  const dragging = useRef(null)
  const requestNumber = useRef(0)
  const savingRef = useRef(false)
  const [history, setHistory] = useState([])

  const load = useCallback(async () => {
    const request = ++requestNumber.current
    const next = await api.get('/api/house')
    if (request !== requestNumber.current) return
    setData(next)
    setBalance(next.balance)
  }, [setBalance])

  useEffect(() => {
    const refresh = () => load().catch(e => setStatus({kind:'error', text:e.message}))
    refresh()
    const unsubscribe = subscribe('house', refresh)
    const unsubscribeResume = subscribe('resumed', refresh)
    const unsubscribePet = subscribe('pet', next => {
      if (!next?.id) return
      if (!next.interaction) { refresh(); return }
      setData(old => old && ({
        ...old, pet:old.pets?.some(p => p.active && p.id === next.id) ? {...old.pet,...next} : old.pet,
        pets:old.pets?.map(p => p.id === next.id ? {...p,...next} : p),
      }))
      clearTimeout(reactionTimeout.current)
      setReaction({id:next.id, action:next.interaction.action, key:next.interaction.id})
      reactionTimeout.current=setTimeout(() => setReaction(null),2600)
    })
    return () => {
      requestNumber.current++
      unsubscribe()
      unsubscribeResume()
      unsubscribePet()
      clearTimeout(reactionTimeout.current)
    }
  }, [load])

  const savedRoom = data?.rooms.find(r => r.code === roomCode)
  const editing = edit?.code === roomCode
  const room = editing ? { ...savedRoom, ...edit } : savedRoom
  const draft = room?.items || []
  const lotRooms = useMemo(() => data?.rooms.map(r =>
    edit?.code === r.code ? { ...r, ...edit } : r
  ) || [], [data?.rooms, edit])
  const reserved = useMemo(() =>
    roomDoorCells(data?.rooms || [], data?.doors || [], roomCode),
    [data?.rooms, data?.doors, roomCode])
  const aqui = data?.pet?.chosen && data.pet.room_code === roomCode

  function beginEdit() {
    const { code, revision, items, floor, wall } = savedRoom
    setEdit({ code, revision, items, floor, wall })
    setSelectedId(null)
    setStatus(null)
    setHistory([])
  }

  function changeEdit(changes, remember = true) {
    if (!editing || savingRef.current) return
    if (remember) setHistory(previous => [...previous.slice(-29), edit])
    setEdit(current => current?.code === roomCode ? { ...current, ...changes } : current)
  }

  function setDraft(items) {
    changeEdit({items})
  }

  function endEdit() {
    setEdit(null)
    setHistory([])
    setSelectedId(null)
    setHover(null)
    dragging.current = null
  }

  function undo() {
    if (!history.length || savingRef.current) return
    setEdit(history[history.length - 1])
    setHistory(history.slice(0, -1))
    setSelectedId(null)
  }

  async function save() {
    if (!editing || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setStatus(null)
    try {
      const result = await api.put(`/api/house/room/${edit.code}/layout`, {
        revision: edit.revision, floor: edit.floor, wall: edit.wall,
        items: edit.items.map(({code,col,row,dir=0}) => ({code,col,row,dir})),
      })
      // A GET started before the save can still arrive afterwards.
      requestNumber.current++
      setData(old => ({ ...old, rooms: old.rooms.map(r => r.code === result.room.code
        && r.revision <= result.room.revision ? result.room : r) }))
      endEdit()
      setStatus({kind:'ok', text:`Decoração de ${room.name} salva.`})
      await load().catch(() => setStatus({kind:'warn',text:'Decoração salva. Reabra a casa para atualizar o inventário.'}))
    } catch (e) {
      setStatus({kind:'error', text:e.status === 409
        ? 'Este cômodo mudou no outro aparelho. Cancele para ver a versão salva.' : e.message})
      if (e.status === 409) await load().catch(() => {})
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function unlock(target) {
    try {
      const result = await api.post(`/api/house/room/${target.code}/unlock`)
      setBalance(result.balance)
      await load()
      setRoomCode(target.code)
    } catch(e) { setStatus({kind:'error',text:e.message}) }
  }
  function finish(kind, value) { changeEdit({ [kind]: value }) }
  const placedCounts = useMemo(() => {
    const counts = new Map()
    for (const r of lotRooms) {
      for (const item of r.items) counts.set(item.code, (counts.get(item.code) || 0) + 1)
    }
    return counts
  }, [lotRooms])
  const remaining = spec => spec.owned - (placedCounts.get(spec.code) || 0)
  const nextLocalId = useRef(0)
  function place(spec, col, row, dir=0) {
    const id = 'draft-' + ++nextLocalId.current
    setDraft([...draft, { ...spec, id, col, row, dir, w:dir%2 ? spec.d : spec.w, d:dir%2 ? spec.w : spec.d }])
    setSelectedId(id)
    setStatus(null)
  }
  function add(spec) {
    if(remaining(spec) <= 0) {
      setStatus({kind:'error',text:`Vocês só têm ${spec.owned} de ${spec.name}. Para usar outro, compre na loja.`}); return
    }
    for(let row=0;row<room.h;row++) for(let col=0;col<room.w;col++) if(fits(spec,col,row,room,draft,reserved)) { place(spec,col,row); return }
    setStatus({kind:'error',text:'Não achei espaço livre para esse móvel.'})
  }
  function rotateSelected() {
    if (!selected) return
    const spec=data.catalog.find((x)=>x.code===selected.code)
    // Quadro só gira entre as paredes que EXISTEM. Ver `NA_PAREDE`.
    if (!spec) return
    const naParede=NA_PAREDE.has(spec.shape)
    const dir=naParede
      ? DIRECOES_DE_PAREDE[(DIRECOES_DE_PAREDE.indexOf(selected.dir)+1)%DIRECOES_DE_PAREDE.length]
      : (selected.dir+1)%4
    const turned={...selected,dir,w:dir%2?spec.d:spec.w,d:dir%2?spec.w:spec.d}
    const others=draft.filter((i)=>i.id!==selected.id)
    if(!fits(turned,turned.col,turned.row,room,others,reserved)) { setStatus({kind:'error',text:'Não dá para girar aqui: o móvel bateria em algo ou na parede.'}); return }
    setDraft(draft.map((i)=>i.id===selected.id?turned:i)); setStatus(null)
  }
  async function bringPet() {
    try { const result=await api.post('/api/pet/move',{room_code:room.code}); setData((old)=>({...old,pet:{...old.pet,...result.pet},pets:old.pets?.map((p)=>p.active?{...p,...result.pet}:p)})); setStatus({kind:'ok',text:`${result.pet.name} veio para ${room.name.toLowerCase()}.`}) }
    catch(e){setStatus({kind:'error',text:e.message})}
  }
  function reactToPet(pet) {
    clearTimeout(reactionTimeout.current)
    setReaction({id:pet.id, action:pet.sick ? 'triste' : 'feliz'})
    window.casalSound?.('pet', pet.species)
    reactionTimeout.current = setTimeout(() => setReaction(null), 1800)
  }

  async function interactPet() {
    const active = data.pets?.find(p => p.active) || { ...data.pet, id:0 }
    reactToPet(active)
    try {
      const result = await api.post('/api/pet/cuddle')
      setData(old => ({ ...old, pet:{ ...old.pet, ...result.pet } }))
      setStatus({kind:'ok', text:`${result.pet.name} adorou o carinho.`})
    } catch(e) {
      setStatus({kind:e.status === 400 ? 'warn' : 'error', text:e.message})
    }
  }

  function selectRoom(code) {
    if (code === roomCode) return
    if (editing && code !== roomCode) {
      setStatus({kind:'warn',text:'Salve ou cancele a decoração deste cômodo antes de selecionar outro.'})
      return
    }
    setSelectedId(null)
    setRoomCode(code)
  }

  function pick(tile,_event,moving) {
    // Na planta única o toque traz também o cômodo. Em modo de decoração,
    // tocar outro cômodo o seleciona; a câmera não troca de cenário nem volta
    // para o começo — só muda qual acabamento/inventário o editor está mexendo.
    if (tile.roomCode && tile.roomCode !== room.code) {
      if (!moving) selectRoom(tile.roomCode)
      return
    }
    if (!editing || savingRef.current) return
    if (!moving) {
      const hit = [...draft].reverse().find(i =>
        tile.col >= i.col && tile.col < i.col + i.w && tile.row >= i.row && tile.row < i.row + i.d)
      dragging.current = hit && {
        id:hit.id, dx:tile.col-hit.col, dy:tile.row-hit.row, moved:false,
      }
      setSelectedId(hit?.id ?? null)
      return
    }
    const drag = dragging.current
    const item = draft.find(i => i.id === drag?.id)
    if (!item) return
    const col = tile.col - drag.dx, row = tile.row - drag.dy
    if (col === item.col && row === item.row) return
    const ok = fits(item, col, row, room, draft.filter(i => i.id !== drag.id), reserved)
    setHover({ ...tile, col, row, w:item.w, d:item.d, ok })
    if (ok) {
      changeEdit({items:draft.map(i => i.id === drag.id ? {...i,col,row} : i)}, !drag.moved)
      drag.moved = true
    }
  }

  if (!data || !room) return status?.kind === 'error'
    ? <div className="card" role="alert"><p>{status.text}</p><button className="btn" onClick={() => load().then(() => setStatus(null)).catch(e => setStatus({kind:'error',text:e.message}))}>Tentar de novo</button></div>
    : <div className="full-center"><div className="spinner" /></div>
  const selected=draft.find(i=>i.id===selectedId)
  const selectedSpec=selected && data.catalog.find(s=>s.code===selected.code)
  const extendable = ['rail_fence','slat_divider','lavender_planter'].includes(selected?.shape)
  function extension(sign) {
    // Comprimento físico da peça já girada; encaixa as extremidades na grade.
    const horizontal=selected.dir % 2 === 0
    return {
      col:selected.col + (horizontal ? sign*selected.w : 0),
      row:selected.row + (horizontal ? 0 : sign*selected.d),
    }
  }

  return (
    <>
      <div className="row between">
        <h1 className="screen-title">Nossa casa</h1>
        <span className="pill mustard"><Icon name="heart" size={14}/>{data.balance}</span>
      </div>

      {status&&<p className={`notice ${status.kind}`}>{status.text}</p>}
      <p className="property-caption">
        Uma casa só: arraste o cenário para passear pelos cômodos e pelo quintal.
      </p>

      {/* Não há mais "fora" e "dentro", nem um canvas por cômodo. Todos os
          espaços abertos estão na mesma planta e compartilham as mesmas
          coordenadas, paredes e portas. */}
      <div className="scene-frame lot-frame">
        <HouseLotCanvas
          rooms={lotRooms}
          doors={data.doors}
          activeRoom={{ ...room, items: draft }}
          editing={editing}
          hover={hover}
          selectedId={selectedId}
          pets={(data.pets?.length ? data.pets : [{...data.pet, id:0, active:true}]).map(p => ({
            ...p, ...(p.active ? data.pet : {}), id:p.id, reaction:reaction?.id === p.id ? reaction.action : null,
            actionKey:reaction?.id === p.id ? reaction.key : undefined,
          }))}
          onTapPet={reactToPet}
          onPickTile={pick}
          onReleaseTile={()=>{dragging.current=null;setHover(null)}}
        />
      </div>

      <div className="room-tabs">{data.rooms.map((r)=><button key={r.code} className={roomCode===r.code?'active':''} onClick={()=>selectRoom(r.code)}>{!r.unlocked&&<Icon name="lock" size={13}/>} {r.name}</button>)}</div>
      {!room.unlocked ? <div className="card center"><Icon name="lock" size={36}/><h2>{room.name} está fechado</h2><p className="muted">Abrir custa {room.unlock_price} Corações.</p><button className="btn btn-primary" onClick={()=>unlock(room)}>Abrir cômodo</button></div> : <>
      {data.pet.chosen && (
        <div className="pet-at-home">
          <span>
            <strong>{data.pet.name}</strong>{' '}
            {aqui
              ? (reaction && reaction.id === data.pets?.find(p => p.active)?.id ? 'reagiu ao toque' : `está em ${room.name}`)
              : `está em ${data.rooms.find((r) => r.code === data.pet.room_code)?.name || 'outro cômodo'}`}
            .
          </span>
          {aqui ? (
            <button className="btn btn-sm" onClick={interactPet}>Fazer carinho</button>
          ) : (
            <button className="btn btn-sm" onClick={bringPet}>Chamar para cá</button>
          )}
        </div>
      )}

      <div className="row" style={{gap:8,marginTop:12}}>
        {editing ? <>
          <button className="btn btn-ghost" disabled={saving} onClick={() => { endEdit(); setStatus(null) }}>Cancelar</button>
          <button className="btn btn-primary grow" disabled={saving || savedRoom.revision !== edit.revision} onClick={save}>
            <Icon name="check" size={17}/> {saving ? 'Salvando…' : 'Salvar para nós dois'}
          </button>
        </> : <button className="btn btn-ghost grow" onClick={beginEdit}><Icon name="palette" size={17}/> Arrastar e decorar</button>}
      </div>
      {!editing && <Link className="btn btn-ghost btn-block" to="/loja?tab=house">Escolher peças na loja</Link>}
      {editing && <fieldset disabled={saving} className="house-editor card">
        <legend>Decorar {room.name}</legend>
        {savedRoom.revision !== edit.revision && <p className="notice warn" role="status">O outro aparelho salvou uma mudança. Cancele para carregar a nova versão.</p>}
        <button className="btn btn-sm" disabled={!history.length} onClick={undo}>Desfazer</button>
        <div className="finish-row">
          <label>Piso<select aria-label="Piso" value={room.floor} onChange={e => finish('floor', e.target.value)}>{data.floors.map(x => <option key={x}>{x}</option>)}</select></label>
          {!room.outdoor && <label>Parede<select aria-label="Parede" value={room.wall} onChange={e => finish('wall', e.target.value)}>{data.walls.map(x => <option key={x}>{x}</option>)}</select></label>}
        </div>
        {draft.length > 0 && <label className="field"><span>Objetos neste cômodo</span>
          <select value={selectedId ?? ''} onChange={e => setSelectedId(draft.find(i => String(i.id) === e.target.value)?.id ?? null)}>
            <option value="">Escolha um objeto</option>
            {draft.map(i => <option key={i.id} value={i.id}>{data.catalog.find(s => s.code === i.code)?.name || i.code} · coluna {i.col+1}, linha {i.row+1}</option>)}
          </select>
        </label>}
        {selected && <>
          <div className="selected-tools">
            <button className="btn btn-sm" onClick={rotateSelected}>Girar</button>
            <button className="btn btn-sm btn-danger" onClick={() => { setDraft(draft.filter(i => i.id !== selected.id)); setSelectedId(null) }}>Guardar</button>
          </div>
          {extendable && selectedSpec && <div className="field">
            <span>Prolongar {selectedSpec.name.toLowerCase()} · {remaining(selectedSpec)} no inventário</span>
            <div className="finish-row">{[-1,1].map(sign => {
              const {col,row}=extension(sign)
              const available=remaining(selectedSpec)>0 && fits(selected,col,row,room,draft,reserved)
              return <button key={sign} className="btn btn-sm" disabled={!available}
                onClick={() => place(selectedSpec,col,row,selected.dir)}>
                {sign < 0 ? 'Estender antes' : 'Estender depois'}
              </button>
            })}</div>
          </div>}
          <div className="finish-row" role="group" aria-label="Mover uma casa na grade">
            {[[-1,0,'↖'],[0,-1,'↗'],[1,0,'↘'],[0,1,'↙']].map(([dx,dy,arrow]) => {
              const col=selected.col+dx, row=selected.row+dy
              const allowed=fits(selected,col,row,room,draft.filter(i => i.id !== selected.id),reserved)
              return <button key={arrow} type="button" className="btn btn-sm" aria-label={`Mover para coluna ${col+1}, linha ${row+1}`}
                disabled={!allowed} onClick={() => setDraft(draft.map(i => i.id === selected.id ? {...i,col,row} : i))}>{arrow}</button>
            })}
          </div>
        </>}
        <p className="card-title">Móveis de vocês</p>
        <div className="furniture-tray">{data.catalog.filter(s => room.outdoor ? s.subcategory === 'quintal' : s.subcategory !== 'quintal').map(spec => {
          const available = remaining(spec)
          return <button key={spec.code} disabled={available <= 0} onClick={() => add(spec)}>
            <ItemPreview item={{category:'house',metadata:{shape:spec.shape,width:spec.w,height:spec.d}}} scale={1}/>
            <span>{spec.name}</span><small>{available} para colocar</small>
          </button>
        })}</div>
      </fieldset>}
      </>}
    </>
  )
}
