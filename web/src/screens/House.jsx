import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Link } from 'react-router-dom'

import { api } from '../api'
import { DIRECOES_DE_PAREDE, NA_PAREDE } from '../render/furniture'
import HouseLotCanvas from '../render/HouseLotCanvas'
import { roomDoorCells } from '../render/housePlan'
import ItemPreview from '../components/ItemPreview'
import MaterialEditor from '../components/construction/MaterialEditor'
import PartitionEditor from '../components/construction/PartitionEditor'
import RoomDesigns from '../components/construction/RoomDesigns'
import { cutsItem, internalEdge, partitionIssue, tracePartitions } from '../components/construction/partitions'
import PetRoutinePanel from '../components/PetRoutinePanel'
import RoomFixtureControls from '../components/RoomFixtureControls'
import {reconcileRoomFixtures,useRoomFixtures} from './useRoomFixtures'
import { extendStroke, isRoomCell, startStroke, strokeChanged } from '../components/construction/paving'
import Icon from '../components/Icon'
import { subscribe, useStore } from '../store'

function fits(item, col, row, room, others, reserved=new Set()) {
  const { w, d } = item
  if (col < 0 || row < 0 || col + w > room.w || row + d > room.h) return false
  if (room.partitions?.some(p => cutsItem(p,{col,row,w,d}))) return false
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
  const fixtureEvents = useRef(new Map())
  const savingRef = useRef(false)
  const [history, setHistory] = useState([])
  const [mode, setMode] = useState('piso')
  const [material, setMaterial] = useState(null)
  const [shape, setShape] = useState('brush')
  const [preview, setPreview] = useState(null)
  const [compareSaved, setCompareSaved] = useState(false)
  const stroke = useRef(null)
  const reformButton = useRef(null)
  const compareButton = useRef(null)
  const firstMode = useRef(null)
  const wasEditing = useRef(false)
  const enteredByKeyboard = useRef(false)
  const [wallTool, setWallTool] = useState({axis:'v',kind:'wall',height:'full'})

  const [focusItem,setFocusItem]=useState(null)
  const cleaningIds = useRef(new Set())
  const [cleaning, setCleaning] = useState([])
  const onActivity = useCallback(run => {
    if (!run?.id) return
    setData(old => {
      if (!old) return old
      const runs = old.routines || []
      if (run.status !== 'active') return {...old, routines:runs.filter(row => row.id !== run.id)}
      return {...old, routines:[...runs.filter(row => row.pet_id !== run.pet_id),run]}
    })
  }, [])

  const load = useCallback(async () => {
    const request = ++requestNumber.current
    const next = await api.get('/api/house')
    if (request !== requestNumber.current) return
    setData(old=>({...next,rooms:next.rooms.map(room=>reconcileRoomFixtures(
      room,old?.rooms.find(r=>r.code===room.code),fixtureEvents.current,
    ))}))
    setBalance(next.balance)
    return next
  }, [setBalance])

  useEffect(() => {
    const refresh = () => load().catch(e => setStatus({kind:'error', text:e.message}))
    refresh()
    const unsubscribe = subscribe('house', refresh)
    const unsubscribeInventory=subscribe('inventory',event=>{if(event?.category==='house')refresh()})
    const unsubscribeRoutines = subscribe('pet_routine', onActivity)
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
      unsubscribeInventory()
      unsubscribeResume()
      unsubscribeRoutines()
      unsubscribePet()
      clearTimeout(reactionTimeout.current)
    }
  }, [load,onActivity])

  const savedRoom = data?.rooms.find(r => r.code === roomCode)
  const fixtures=useRoomFixtures({room:savedRoom,setData,reload:load,setStatus,fixtureEvents})
  const editing = edit?.code === roomCode
  useLayoutEffect(() => {
    if (wasEditing.current === editing) return
    wasEditing.current = editing
    if (editing) firstMode.current?.focus({preventScroll:!enteredByKeyboard.current})
    else reformButton.current?.focus()
  }, [editing])

  const cancelGesture = useCallback(() => {
    const drag = dragging.current
    if (drag?.moved) {
      setEdit(drag.original)
      setHistory(drag.history)
    }
    dragging.current = null
    stroke.current = null
    setPreview(null)
    setHover(null)
  }, [])

  useEffect(() => {
    if (!editing) return
    const hidden = () => { if (document.hidden) cancelGesture() }
    const escape = e => {
      if (e.key === 'Escape' && (stroke.current || dragging.current)) cancelGesture()
    }
    window.addEventListener('blur',cancelGesture)
    window.addEventListener('keydown',escape)
    document.addEventListener('visibilitychange',hidden)
    return () => {
      window.removeEventListener('blur',cancelGesture)
      window.removeEventListener('keydown',escape)
      document.removeEventListener('visibilitychange',hidden)
    }
  }, [editing,cancelGesture])
  const room = editing ? { ...savedRoom, ...edit, ...preview } : savedRoom
  const draft = room?.items || []
  const lotRooms = useMemo(() => data?.rooms.map(r =>
    edit?.code === r.code ? { ...r, ...edit, ...preview } : r
  ) || [], [data?.rooms, edit, preview])
  const reserved = useMemo(() =>
    roomDoorCells(data?.rooms || [], data?.doors || [], roomCode),
    [data?.rooms, data?.doors, roomCode])
  const aqui = data?.pet?.chosen && data.pet.room_code === roomCode
  const entrances = useMemo(() => {
    const open = new Set(data?.rooms.filter(r => r.unlocked).map(r => r.code))
    const doors = (data?.doors || []).filter(d => open.has(d.a) && open.has(d.b))
    return roomDoorCells(data?.rooms || [], doors, roomCode)
  }, [data?.rooms, data?.doors, roomCode])
  const shortage = useMemo(() => {
    if (!edit?.designName || !data) return ''
    const needed = new Map()
    for (const item of edit.items) needed.set(item.code, (needed.get(item.code) || 0) + 1)
    const messages = []
    for (const [code, count] of needed) {
      const spec = data.catalog.find(item => item.code === code)
      const elsewhere = data.rooms.filter(r => r.code !== edit.code)
        .reduce((sum, r) => sum + r.items.filter(item => item.code === code).length, 0)
      const missing = count - Math.max(0,(spec?.owned || 0) - elsewhere)
      if (missing > 0) {
        const unavailable = missing === 1 ? '1 unidade indisponível' : missing + ' unidades indisponíveis'
        const placed = elsewhere === 1 ? '1 em outro cômodo' : elsewhere + ' em outros cômodos'
        messages.push((spec?.name || code) + ' · ' + unavailable + ' (' + placed + ').')
      }
    }
    return messages.length ? messages.join(' ') + ' Em Móveis, selecione o excedente e use Guardar.' : ''
  }, [edit,data])
  const issue = editing ? shortage || partitionIssue(room,entrances) : ''
  const viewingSaved = editing && !!edit.designName && compareSaved

  function openDesign(project) {
    if (!editing || savingRef.current || stroke.current || dragging.current) return false
    changeEdit({...project.decoration, designName:project.name})
    requestAnimationFrame(() => compareButton.current?.focus())
    setSelectedId(null)
    setStatus(null)
    return true
  }

  function beginEdit(event) {
    enteredByKeyboard.current = event.detail === 0
    const { code, revision, items, floor, wall } = savedRoom
    setEdit({ code, revision, items, floor, wall, tiles: savedRoom.tiles || [], partitions:savedRoom.partitions || [] })
    setMode('piso')
    setMaterial(data.tile_materials?.[0] || floor)
    setShape('brush')
    setWallTool({axis:'v',kind:'wall',height:'full'})
    setSelectedId(null)
    setStatus(null)
    setHistory([])
  }

  function changeEdit(changes, remember = true) {
    if (!editing || savingRef.current) return
    setCompareSaved(false)
    if (remember) setHistory(previous => [...previous.slice(-29), edit])
    setEdit(current => current?.code === roomCode ? { ...current, ...changes } : current)
  }

  function setDraft(items) {
    changeEdit({items})
  }

  function endEdit() {
    setCompareSaved(false)
    stroke.current = null
    setPreview(null)
    setEdit(null)
    setHistory([])
    setSelectedId(null)
    setHover(null)
    dragging.current = null
  }

  function undo() {
    setCompareSaved(false)
    if (stroke.current || dragging.current) { cancelGesture(); return }
    if (!history.length || savingRef.current) return
    setEdit(history[history.length - 1])
    setHistory(history.slice(0, -1))
    setSelectedId(null)
  }

  function selectMode(next) {
    setCompareSaved(false)
    cancelGesture()
    setSelectedId(null)
    setHover(null)
    setMode(next)
  }

  function onFloorStroke(tile, phase) {
    if (!editing || mode !== 'piso' || savingRef.current) return
    if (phase === 'cancel') {
      stroke.current = null
      setPreview(null)
      return
    }
    const valid = isRoomCell(room, tile)
    if (phase === 'start') {
      if (!valid || stroke.current) return
      stroke.current = startStroke(edit, tile, material, material === null ? 'brush' : shape)
    }
    const current = stroke.current
    if (!current) return
    if (valid && (phase === 'start' || current.last.col !== tile.col || current.last.row !== tile.row)) {
      setPreview({tiles:extendStroke(current, tile)})
    }
    if (phase === 'end') {
      if (strokeChanged(current)) changeEdit({tiles: [...current.cells.values()]})
      stroke.current = null
      setPreview(null)
    }
  }

  function onWallStroke(tile, phase) {
    if (!editing || mode !== 'divisorias' || savingRef.current) return
    if (phase === 'cancel') {
      stroke.current = null
      setPreview(null)
      return
    }
    if (phase === 'start') {
      if (stroke.current) return
      if (!internalEdge(room,tile,wallTool.axis)) {
        setStatus({kind:'warn',text:'Escolha uma aresta entre duas células do cômodo.'})
        return
      }
      setStatus(null)
      stroke.current = {origin:tile, last:tile, tool:wallTool, parts:edit.partitions}
    }
    const current = stroke.current
    if (!current) return
    if (isRoomCell(room,tile) && (phase==='start' || tile.col!==current.last.col || tile.row!==current.last.row)) {
      current.last = tile
      current.parts = tracePartitions(edit.partitions, current.tool, current.origin, tile)
      setPreview({partitions:current.parts})
    }
    if (phase === 'end') {
      if (current.parts !== edit.partitions) changeEdit({partitions:current.parts})
      stroke.current = null
      setPreview(null)
    }
  }

  async function save() {
    if (!editing || viewingSaved || savingRef.current || issue || stroke.current || dragging.current) return
    savingRef.current = true
    setSaving(true)
    setStatus(null)
    try {
      const result = await api.put(`/api/house/room/${edit.code}/layout`, {
        revision: edit.revision, floor: edit.floor, wall: edit.wall, tiles: edit.tiles, partitions:edit.partitions,
        items: edit.items.map(({code,col,row,dir=0}) => ({code,col,row,dir})),
      })
      // A GET started before the save can still arrive afterwards.
      requestNumber.current++
      setData(old => ({ ...old, rooms: old.rooms.map(r => r.code === result.room.code
        && r.revision <= result.room.revision ? reconcileRoomFixtures(result.room,r,fixtureEvents.current) : r) }))
      endEdit()
      setStatus({kind:'ok', text:`Decoração de ${room.name} salva.`})
      await load().catch(() => setStatus({kind:'warn',text:'Decoração salva. Reabra a casa para atualizar o inventário.'}))
    } catch (e) {
      setStatus({kind:'error', text:e.status === 409
        ? 'Este cômodo mudou no outro aparelho. Cancele para ver a versão salva.' : e.message})
      if (e.status === 409 || e.status === 403) await load().catch(() => {})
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
  function finish(kind, value) {
    if (edit[kind] !== value) changeEdit({ [kind]: value })
  }
  const placedCounts = useMemo(() => {
    const counts = new Map()
    for (const r of lotRooms) {
      for (const item of r.items) counts.set(item.code, (counts.get(item.code) || 0) + 1)
    }
    return counts
  }, [lotRooms])
  const remaining = spec => Math.max(0, spec.owned - (placedCounts.get(spec.code) || 0))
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
  function updateResident(pet) {
    setData(old => {
      if(!old)return old
      const selected=old.pets?.find(resident=>resident.active)
      return {...old,pet:!selected || selected.id===pet.id ? {...old.pet,...pet} : old.pet,
        pets:old.pets?.map(resident=>resident.id===pet.id ? {...resident,...pet} : resident)}
    })
  }

  async function bringPet() {
    const id=data.pets?.find(p=>p.active)?.id
    try{
      const result=await api.post('/api/pet/move'+(id?'?pet_id='+id:''),{room_code:room.code})
      updateResident(result.pet)
      setStatus({kind:'ok',text:`${result.pet.name} está indo para ${room.name.toLowerCase()}.`})
    }catch(e){
      setStatus({kind:'error',text:e.message})
      if(e.status===409)load().catch(()=>{})
    }
  }

  async function cleanMess(mess) {
    if (!mess?.id || cleaningIds.current.has(mess.id)) return
    cleaningIds.current.add(mess.id)
    setCleaning([...cleaningIds.current])
    try {
      try {
        await api.post(`/api/pet/mess/${mess.id}/clean`)
        setStatus({kind:'ok', text:'Tudo limpo por aqui.'})
      } catch (e) {
        if (e.status !== 404) throw e
        setStatus({kind:'ok', text:'Essa sujeira já foi limpa.'})
      }
      setData(old => ({...old, rooms:old.rooms.map(r => ({...r, mess:r.mess.filter(m => m.id !== mess.id)}))}))
      await load().catch(() => setStatus({kind:'warn',text:'Sujeira limpa. Reabra a casa para atualizar o lote.'}))
    } catch (e) {
      setStatus({kind:'error', text:e.message})
    } finally {
      cleaningIds.current.delete(mess.id)
      setCleaning([...cleaningIds.current])
    }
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
      const result=await api.post('/api/pet/cuddle'+(active.id?'?pet_id='+active.id:''))
      updateResident(result.pet)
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

  function tapItem(targetRoom,item,event){
    if(editing)return
    if(targetRoom.code!==roomCode)selectRoom(targetRoom.code)
    const control=Object.keys(targetRoom.ambience || {}).find(key=>targetRoom.ambience[key].codes.includes(item.code))
    if(control){fixtures.toggle(targetRoom,control,event);return}
    setFocusItem({roomCode:targetRoom.code,code:item.code,col:item.col,row:item.row})
  }

  function pick(tile,_event,moving) {
    if (viewingSaved) return
    if (editing && mode !== 'moveis') return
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
        id:hit.id, dx:tile.col-hit.col, dy:tile.row-hit.row, moved:false, original:edit, history,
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
  const messActions = room.mess.length > 0 && <div className="construction-mess" role="group" aria-label={'Limpeza de ' + room.name}>
    {room.mess.map(m => <button type="button" key={m.id} className="btn btn-sm btn-sage" disabled={cleaning.includes(m.id)}
      onClick={() => cleanMess(m)}>{cleaning.includes(m.id) ? 'Limpando…' : 'Limpar sujeira'} · coluna {m.col+1}, linha {m.row+1}</button>)}
  </div>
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
    <section className="construction-house" onPointerDownCapture={e => {
      if (!e.isPrimary && (stroke.current || dragging.current)) cancelGesture()
    }}>
      <div className="row between">
        <h1 className="screen-title">Nossa casa</h1>
        <span className="pill mustard"><Icon name="heart" size={14}/>{data.balance}</span>
      </div>

      {status && !editing && <p role="status" className={`notice ${status.kind}`}>{status.text}</p>}
      <div className={'construction-layout' + (editing ? ' in-edit' : '')}>
      <div className="construction-stage">
      <div className="construction-room-head">
        <div><h2>{room.name}</h2><span>{room.outdoor ? 'Área externa' : 'Interior'} · {room.w} × {room.h} células</span></div>
        {!editing && room.unlocked && <button ref={reformButton} type="button" className="construction-entry" onClick={beginEdit}><Icon name="palette" size={18}/> Reformar</button>}
        {editing && <span className="construction-preview">{viewingSaved ? 'Versão salva' : 'Prévia'}</span>}
      </div>
      {editing && edit.designName && <div className="room-design-compare">
        <strong>Rascunho · {edit.designName}</strong>
        <button type="button" className="btn btn-sm" ref={compareButton} aria-pressed={viewingSaved} disabled={saving}
          onClick={() => { cancelGesture(); setSelectedId(null); setCompareSaved(v => !v) }}>
          {viewingSaved ? 'Voltar ao rascunho' : 'Ver decoração salva'}
        </button>
      </div>}

      {/* Não há mais "fora" e "dentro", nem um canvas por cômodo. Todos os
          espaços abertos estão na mesma planta e compartilham as mesmas
          coordenadas, paredes e portas. */}
      <div className="scene-frame lot-frame">
        <HouseLotCanvas
          rooms={viewingSaved ? data.rooms : lotRooms}
          doors={data.doors}
          activeRoom={viewingSaved ? savedRoom : room}
          editing={editing}
          floorTool={editing && !viewingSaved && mode === 'piso'}
          onFloorStroke={onFloorStroke}
          wallTool={editing && !viewingSaved && mode === 'divisorias' ? wallTool : null}
          onWallStroke={onWallStroke}
          routines={data.routines || []}
          hover={hover}
          selectedId={selectedId}
          pets={(data.pets?.length ? data.pets : [{...data.pet, id:0, active:true}]).map(p => ({
            ...p, ...(p.active ? data.pet : {}), id:p.id, reaction:reaction?.id === p.id ? reaction.action : null,
            actionKey:reaction?.id === p.id ? reaction.key : undefined,
          }))}
          onTapPet={reactToPet}
          onTapItem={tapItem}
          onCleanMess={cleanMess}
          onPickTile={pick}
          onReleaseTile={(_tile,event) => {
            if (event?.type === 'pointercancel' || event?.type === 'lostpointercapture') cancelGesture()
            else { dragging.current=null; setHover(null) }
          }}
        />
      </div>

      <div className="room-tabs" role="group" aria-label="Cômodos">{data.rooms.map((r)=><button key={r.code} aria-pressed={roomCode===r.code} aria-label={r.unlocked?r.name:r.name+' · trancado'} className={roomCode===r.code?'active':''} onClick={()=>selectRoom(r.code)}>{!r.unlocked&&<Icon name="lock" size={13}/>} {r.name}</button>)}</div>
      </div>
      <div className="construction-bench">
      {!room.unlocked ? <div className="card center"><Icon name="lock" size={36}/><h2>{room.name} está fechado</h2><p className="muted">Abrir custa {room.unlock_price} Corações.</p><button className="btn btn-primary" onClick={()=>unlock(room)}>Abrir cômodo</button></div> : <>
      {!editing && <RoomFixtureControls room={room} working={fixtures.working} onToggle={fixtures.toggle}
        listening={fixtures.listening} muted={fixtures.muted} onListen={fixtures.listen}/>}
      {!editing && messActions}
      <div hidden={editing}><PetRoutinePanel roomCode={room.code} onActivity={onActivity} focusItem={focusItem}/></div>
      {!editing && data.pet.chosen && (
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

      {!editing && <Link tabIndex={0} className="btn btn-ghost btn-block" to="/loja?tab=house">Escolher peças na loja</Link>}
      {editing && <fieldset disabled={saving} className="construction-editor" aria-label={'Reformar ' + room.name}>
        <div className="construction-header"><h2>Reformar {room.name.toLowerCase()}</h2>
          <button type="button" className="construction-undo" disabled={!history.length || preview !== null} onClick={undo}>↶ Desfazer</button>
        </div>
        {savedRoom.revision !== edit.revision && <p className="notice warn" role="status">O outro aparelho salvou uma mudança. Cancele para carregar a nova versão.</p>}
        <div className="construction-modes" role="group" aria-label="Modo de reforma">
          {[['piso','Pavimentar'], ...(!room.outdoor ? [['divisorias','Divisórias']] : []), ['ambiente','Ambiente'], ['moveis','Móveis']].map(([id,label]) =>
            <button type="button" ref={id==='piso'?firstMode:undefined} key={id} aria-pressed={mode === id} onClick={() => selectMode(id)}>{label}</button>)}
        </div>
        {mode === 'divisorias' ? <PartitionEditor room={room} tool={wallTool} onTool={setWallTool} onStroke={onWallStroke}/>
        : mode !== 'moveis' ? <MaterialEditor room={room} data={data} mode={mode}
          material={material} onMaterial={setMaterial} shape={shape}
          onShape={next => {setShape(next); if (material === null) setMaterial(data.tile_materials?.[0] || room.floor)}}
          onFinish={finish} onFloorStroke={onFloorStroke}/> : <>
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
        {!data.catalog.some(s => room.outdoor ? s.subcategory === 'quintal' : s.subcategory !== 'quintal') &&
          <p className="construction-hint">Os móveis comprados para este ambiente aparecem aqui.</p>}
        </>}
        <RoomDesigns draft={edit} savedRevision={savedRoom.revision} refreshHouse={load} onOpen={openDesign}/>
        {issue && <p className="notice warn" role="status">{issue}</p>}
        {status && <p role="status" className={`notice ${status.kind}`}>{status.text}</p>}
        <div className="construction-actions">
          <button type="button" className="construction-cancel" onClick={() => { endEdit(); setStatus(null) }}>Cancelar</button>
          <button type="button" className="construction-save" disabled={viewingSaved || !!issue || preview !== null || savedRoom.revision !== edit.revision} onClick={save}>
            {saving ? 'Salvando…' : 'Salvar para nós dois'}
          </button>
        </div>
      </fieldset>}
      {editing && messActions}
      </>}
      </div>
      </div>
    </section>
  )
}
