import { useRef, useState } from 'react'
import { FLOOR_MATERIALS, WALL_MATERIALS, sampleFinish } from './materials'
import './construction.css'

function Samples({title, codes, selected, onSelect, room, wall = false}) {
  const specs = wall ? WALL_MATERIALS : FLOOR_MATERIALS
  return <div className="construction-samples" role="group" aria-label={title}>
    {codes.map(code => <button key={code} type="button" aria-pressed={selected === code}
      onClick={() => onSelect(code)}>
      <span aria-hidden="true" className={'construction-swatch' + (wall ? ' wall-sample' : '')}
        data-finish={wall ? undefined : sampleFinish(code, room)} style={{backgroundColor:specs[code]?.base}}/>
      <span>{specs[code]?.label || 'Outro acabamento'}</span>
    </button>)}
  </div>
}

export function PrecisionGrid({room, onStroke, overlay, axis}) {
  const pointer = useRef(null)
  const [focus, setFocus] = useState(0)
  const lookup = new Map(room.tiles.map(t => [t.row * room.w + t.col, t.material]))
  const edges = new Map(room.partitions?.filter(p => p.axis === axis).map(p => [p.row*room.w+p.col,p]))
  const tileAt = (col, row) => ({roomCode: room.code, col, row})
  function locate(e) {
    const box = e.currentTarget.getBoundingClientRect()
    const col = Math.floor((e.clientX - box.left) / box.width * room.w)
    const row = Math.floor((e.clientY - box.top) / box.height * room.h)
    return col >= 0 && col < room.w && row >= 0 && row < room.h ? tileAt(col, row) : null
  }
  function stop(e, phase) {
    if (pointer.current !== e.pointerId) return
    pointer.current = null
    onStroke(phase === 'cancel' ? null : locate(e), phase)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  function down(e) {
    if (!e.isPrimary) {
      pointer.current = null
      onStroke(null, 'cancel')
      return
    }
    if (e.button !== 0) return
    if (pointer.current !== null) onStroke(null, 'cancel')
    pointer.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    onStroke(locate(e), 'start')
  }
  function navigate(e, col, row) {
    const directions = {ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1]}
    const dir = directions[e.key]
    if (!dir) return
    e.preventDefault()
    const next = Math.min(room.h-1, Math.max(0, row+dir[1])) * room.w
      + Math.min(room.w-1, Math.max(0, col+dir[0]))
    e.currentTarget.parentElement.children[next].focus()
  }
  return <details className="construction-plan">
    <summary>Desenhar na vista superior <span>{room.w} × {room.h}</span></summary>
    <p className="construction-key-hint">Use as setas para escolher o quadrado e Espaço ou Enter para aplicar.</p>
    <div className="construction-map"><div className="construction-grid" style={{'--cols':room.w}}
      role="group" aria-label={'Grade de ' + room.name}
      onPointerDown={down} onPointerUp={e => stop(e, 'end')}
      onPointerMove={e => {if (pointer.current === e.pointerId) onStroke(locate(e), 'move')}}
      onLostPointerCapture={e => stop(e, 'cancel')} onPointerCancel={e => stop(e, 'cancel')}>
      {Array.from({length: room.w * room.h}, (_, index) => {
        const col = index % room.w, row = Math.floor(index / room.w)
        const material = lookup.get(index) || room.floor
        const edge = edges.get(index)
        const segment = edge ? ({wall:'parede',door:'porta',window:'janela'})[edge.kind] + (edge.height==='half'?' de meia altura':' inteira') : 'livre'
        const description = axis ? (axis==='v'?'borda esquerda':'borda de trás') + ', ' + segment : FLOOR_MATERIALS[material]?.label || 'Acabamento'
        return <button key={index} type="button" data-finish={sampleFinish(material, room)}
          style={{backgroundColor:FLOOR_MATERIALS[material]?.base, backgroundPosition:`${col*100}% ${row*100}%`}}
          tabIndex={focus === index ? 0 : -1} onFocus={() => setFocus(index)}
          aria-label={`Coluna ${col+1}, linha ${row+1}, ${description}`}
          onKeyDown={e => navigate(e, col, row)}
          onClick={e => {
            if (e.detail !== 0) return
            const tile = tileAt(col, row)
            onStroke(tile, 'start')
            onStroke(tile, 'end')
          }}/>
      })}
    </div>{overlay}</div>
  </details>
}

export default function MaterialEditor({room, data, mode, material, onMaterial, shape, onShape, onFinish, onFloorStroke}) {
  if (mode === 'ambiente') return <>
    <h3 className="construction-label">Piso de fundo</h3>
    <Samples title="Piso de fundo" room={room} codes={data.floors} selected={room.floor} onSelect={v => onFinish('floor', v)}/>
    {!room.outdoor && <>
      <h3 className="construction-label">Cor das paredes</h3>
      <Samples title="Cor das paredes" codes={data.walls} selected={room.wall} onSelect={v => onFinish('wall', v)} wall/>
    </>}
  </>
  return <>
    <div className="construction-label"><h3>Revestimentos</h3><span>{room.tiles.length} / {room.w * room.h} quadrados</span></div>
    <Samples title="Revestimentos" room={room} codes={data.tile_materials || data.floors} selected={material} onSelect={onMaterial}/>
    <div className="construction-tools" role="group" aria-label="Ferramenta de piso">
      <button type="button" aria-pressed={shape === 'brush' && material !== null} onClick={() => onShape('brush')}>Traço livre</button>
      <button type="button" aria-pressed={shape === 'area' && material !== null} onClick={() => onShape('area')}>Retângulo</button>
      <button type="button" aria-pressed={material === null} onClick={() => onMaterial(null)}>Borracha</button>
    </div>
    <p className="construction-hint">{material === null ? 'Arraste para revelar o piso de fundo.'
      : shape === 'area' ? 'Arraste de um canto ao outro para revestir um retângulo.'
      : 'Toque no chão ou arraste para desenhar um caminho.'}</p>
    <PrecisionGrid room={room} onStroke={onFloorStroke}/>
  </>
}
