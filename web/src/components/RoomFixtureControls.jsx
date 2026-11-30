import './roomFixtures.css'

const entries={
  lights:{name:'Iluminação',on:'Acesa',off:'Apagada'},
  music:{name:'Música',on:'Tocando',off:'Desligada'},
  water:{name:'Fonte',on:'Ligada',off:'Desligada'},
}

export default function RoomFixtureControls({room,working,onToggle,listening,muted,onListen}) {
  const installed=Object.keys(room.ambience || {}).filter(control=>entries[control])
  if(!installed.length)return null
  return <div className="fixture-controls" role="group" aria-label={'Interruptores de '+room.name}>
    {installed.map(control=>{
      const labels=entries[control],enabled=room.ambience[control].enabled
      return <button key={control} type="button" disabled={working.includes(room.code+'/'+control)}
        aria-pressed={enabled} onClick={event=>onToggle(room,control,event)}>
        <span>{labels.name}</span><span className="fixture-position">{enabled?labels.on:labels.off}</span>
      </button>
    })}
    {!listening && (room.ambience.music?.enabled || room.ambience.water?.enabled) &&
      <button type="button" onClick={event=>onListen(room,event)}>
        {muted?'Ativar som neste aparelho':'Ouvir neste aparelho'}
      </button>}
  </div>
}
