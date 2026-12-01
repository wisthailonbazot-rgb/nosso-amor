import {Link} from 'react-router-dom'
import {CITY_PLACES} from '../render/cityMap'
import './cityWalk.css'

const names=Object.fromEntries(CITY_PLACES.map(p=>[p.code,p.name]))
const memories={
  praca:['Jardim da praça','Flores e terra fresca junto ao caminho.'],
  mercado:['Cheiro de feira','Uma parada entre as cores e os aromas do mercado.'],
  petshop:['Na porta do pet shop','Uma vitrine cheia de brinquedos para observar.'],
  fliperama:['Luzes do fliperama','As cores da fachada mudam enquanto vocês passam.'],
  missoes:['Sombra da central','Uma pausa no caminho para observar o movimento.'],
}

export default function CityWalkPanel({walk}) {
 const {data,active,busy,error,message,start,cancel,go,arrive,refresh}=walk
 const pet=data?.pet
 if(!data)return error?<div className="walk-panel" role="alert">{error} <button onClick={refresh}>Tentar de novo</button></div>:null
 if(!pet)return <div className="walk-panel"><Link to="/pet">Escolher um bichinho para passear</Link></div>
 const leg=active?.progress.leg,visits=active?.progress.visits || []
 return <section className="walk-panel" aria-label="Passeio do bichinho">
   <div className="walk-heading"><h2>Passeio com {pet.name}</h2>
     {!active && <button type="button" className="walk-start" disabled={busy} onClick={start}>Sair para passear</button>}
   </div>
   {error && <p className="walk-error" role="alert">{error}</p>}
   {message && <p role="status">{message}</p>}
   {active && <>
     {leg ? <div className="walk-route" role="status">
       <strong>{names[leg.from]} → {names[leg.to]}</strong>
       <button type="button" disabled={busy} onClick={arrive}>Chegar agora</button>
     </div> : <>
       <p>{visits.length ? 'Escolha outra parada no mapa ou volte para guardar as descobertas.' : 'Escolha a primeira parada no mapa.'}</p>
       {visits.length>0 && <button className="walk-home" type="button" disabled={busy} onClick={()=>go('casa')}>Voltar para casa</button>}
     </>}
     <button type="button" className="walk-end" disabled={busy} onClick={cancel}>Encerrar sem guardar</button>
   </>}
   <details className="walk-album"><summary>Caderno de passeios <span>{data.album?.length || 0} / 5</span></summary>
     {!data.album?.length ? <p>Visite um lugar com {pet.name} e volte para casa para guardar a primeira descoberta.</p> :
       <ul>{data.album.map(note=>{
         const entry=memories[note.place]
         if(!entry)return null
         return <li key={note.place}><strong>{entry[0]}</strong><span>{entry[1]}</span>
           <small>{new Date(note.first_at).toLocaleDateString('pt-BR')} · {note.visits} {note.visits===1?'visita':'visitas'}</small></li>
       })}</ul>}
   </details>
 </section>
}
