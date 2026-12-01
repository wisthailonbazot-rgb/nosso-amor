import { PrecisionGrid } from './MaterialEditor'

const kinds = [['wall','Parede'],['door','Porta'],['window','Janela'],['erase','Remover']]

export function PartitionOverlay({room}) {
  return <svg className="construction-overlay" viewBox={`0 0 ${room.w} ${room.h}`} aria-hidden="true">
    {room.items.map(item => <rect key={item.id} x={item.col+.08} y={item.row+.08}
      width={item.w-.16} height={item.d-.16} rx=".1" fill="#37423977" stroke="#fff8" strokeWidth=".05"/>)}
    {room.partitions.map(p => <g key={`${p.axis}:${p.col}:${p.row}`}
      transform={`translate(${p.col} ${p.row}) rotate(${p.axis==='v' ? 90 : 0})`}>
      {p.kind === 'wall' ? <path d="M0 0h1" stroke="#313e38" strokeWidth={p.height==='half'?'.09':'.16'}
        strokeDasharray={p.height==='half'?'.18 .05':undefined}/>
      : p.kind === 'door' ? <g fill="none" stroke="#ffe8ab" strokeWidth={p.height==='half'?'.05':'.09'}>
        <path d="M0 0h.14m.72 0H1M.14 0v.70"/><path d="M.14 .70A.7 .7 0 0 0 .84 0" strokeWidth=".04"/>
      </g> : <g stroke="#324e51" strokeWidth={p.height==='half'?'.035':'.06'}>
        <path d="M0 -.09h1v.18H0z" fill="#a4dada"/><path d="M.5 -.09v.18"/>
      </g>}
    </g>)}
  </svg>
}

export default function PartitionEditor({room, tool, onTool, onStroke}) {
  return <>
    <div className="construction-label"><h3>Divisórias internas</h3><span>{room.partitions.length} {room.partitions.length === 1 ? 'segmento' : 'segmentos'}</span></div>
    <div className="construction-parts" role="group" aria-label="Tipo de divisória">
      {kinds.map(([kind,label]) => <button type="button" key={kind} aria-pressed={tool.kind===kind}
        onClick={() => onTool({...tool,kind})}>
        <span aria-hidden="true" className={'partition-sample part-'+kind}/>{label}
      </button>)}
    </div>
    <div className="construction-tools" role="group" aria-label="Direção e altura">
      <button type="button" onClick={() => onTool({...tool,axis:tool.axis==='h'?'v':'h'})}
        aria-label={'Girar traçado, direção ' + (tool.axis==='v'?'vertical':'horizontal')}>
        {tool.axis==='v'?'↕ Vertical':'↔ Horizontal'} ↻</button>
      {tool.kind !== 'erase' && [['full','Inteira'],['half','Meia altura']].map(([height,label]) =>
        <button type="button" key={height} aria-pressed={tool.height===height}
          onClick={() => onTool({...tool,height})}>{label}</button>)}
    </div>
    <p className="construction-hint">{tool.axis==='v'?'Arraste pela borda esquerda dos quadrados, de cima para baixo.':'Arraste pela borda de trás dos quadrados, da esquerda para a direita.'}</p>
    <PrecisionGrid room={room} onStroke={onStroke} axis={tool.axis} overlay={<PartitionOverlay room={room}/>}/>
  </>
}
