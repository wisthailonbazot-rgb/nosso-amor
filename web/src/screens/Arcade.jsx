import { Link, Navigate, useParams } from 'react-router-dom'

const machines = [
  { code: 'corrida', label: 'Corrida' },
  { code: 'bolinha', label: 'Bolinha' },
  { code: 'memoria', label: 'Memória' },
  { code: 'naval', label: 'Batalha naval' },
  { code: 'cozinha', label: 'Cozinha' },
]

export function ArcadeGame({ Games }) {
  const { jogo } = useParams()
  if (!machines.some(machine => machine.code === jogo)) return <Navigate to="/jogos" replace/>
  return <Games key={jogo} gameCode={jogo}/>
}

export default function Arcade() {
  return <section className="arcade">
    <div className="arcade-head">
      <h1 className="screen-title">Fliperama</h1>
    </div>
    <nav className="arcade-floor" aria-label="Máquinas do fliperama">
      <img className="map-illustration" src="/cenarios/fliperama.webp" width="1200" height="800" fetchPriority="high" alt=""/>
      {machines.map(({code, label}) => <Link key={code} to={'/jogos/' + code} className={'arcade-machine arcade-' + code}>
        <span>{label}</span>
      </Link>)}
      <Link className="arcade-machine arcade-street" to="/cidade" aria-label="Sair pela porta para a cidade"><span>Rua</span></Link>
    </nav>
  </section>
}
