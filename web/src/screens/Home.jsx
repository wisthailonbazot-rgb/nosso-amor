import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { api } from '../api'
import { canOpenCycle, useStore, subscribe } from '../store'
import { daysTogether, prettyDay } from '../lib/dates'
import AvatarView from '../components/AvatarView'
import Icon from '../components/Icon'
import LoveTaps from '../components/LoveTaps'

const DESK_OBJECTS = [
  { to: '/momentos', className: 'desk-album', label: 'Álbum' },
  { to: '/datas', className: 'desk-dates', label: 'Agenda' },
  { to: '/tarefas', className: 'desk-tasks', label: 'Tarefas' },
]

function CheckinCard() {
  const setBalance = useStore((s) => s.setBalance)
  const [wallet, setWallet] = useState(null)
  const [earned, setEarned] = useState(null)
  const [busy, setBusy] = useState(false)

  const [erro, setErro] = useState('')

  async function load() {
    setWallet(await api.get('/api/wallet'))
  }

  useEffect(() => {
    load().catch(() => {})
    // volta do segundo plano depois da meia-noite: a sequência precisa reler
    return subscribe('resumed', () => load().catch(() => {}))
  }, [])

  async function checkin() {
    setBusy(true)
    setErro('')
    try {
      const result = await api.post('/api/wallet/checkin')
      setBalance(result.balance)
      if (!result.already) setEarned(result.earned)
      await load()
    } catch {
      setErro('Não foi possível confirmar a presença. Tente novamente.')
    }
    setBusy(false)
  }

  if (!wallet) return null
  const { streak } = wallet

  return (
    <div className="card tight">
      <div className="row between">
        <div className="row">
          <span
            className={streak.current > 0 ? '' : 'muted'}
            style={{ color: streak.current > 0 ? 'var(--mustard-deep)' : undefined }}
          >
            <Icon name="fire" size={26} filled={streak.current > 0} />
          </span>
          <div>
            <div style={{ fontWeight: 700 }}>
              {streak.current > 0 ? `${streak.current} dia${streak.current > 1 ? 's' : ''} seguidos` : 'Sem sequência'}
            </div>
            <div className="muted tiny">
              {streak.checked_in_today
                ? `melhor marca: ${streak.best}`
                : `hoje vale ${wallet.next_checkin_reward} corações`}
            </div>
          </div>
        </div>

        {streak.checked_in_today ? (
          <span className="pill sage">feito hoje</span>
        ) : (
          <button className="btn-accent btn-sm" onClick={checkin} disabled={busy}>
            Marcar presença
          </button>
        )}
      </div>

      {erro && <p role="alert">{erro}</p>}
      {earned !== null && (
        <div className="alert alert-ok pop" style={{ margin: '12px 0 0' }}>
          +{earned} corações! Sequência de {streak.current} dia
          {streak.current > 1 ? 's' : ''}.
        </div>
      )}
    </div>
  )
}

export default function Home() {
  const { user, partner, couple, online, connection, cyclePrivacy } = useStore()
  const [avatars, setAvatars] = useState(null)
  const partnerOnline = !!partner && online.includes(partner.id)
  const days = daysTogether(couple?.start_date)

  useEffect(() => {
    api
      .get('/api/avatar')
      .then((data) => setAvatars({ mine: data.config, partner: data.partner?.config }))
      .catch(() => {})
    return subscribe('avatar', () => {
      api
        .get('/api/avatar')
        .then((data) => setAvatars({ mine: data.config, partner: data.partner?.config }))
        .catch(() => {})
    })
  }, [])

  return <section className="desk-room">
    <h1 className="screen-title">Nossa escrivaninha</h1>
    <div className="desk-layout">
      <nav className="desk-scene" aria-label="Objetos da escrivaninha">
        <img className="map-illustration" src="/cenarios/escrivaninha.webp" width="1200" height="800" fetchPriority="high" alt=""/>
        {DESK_OBJECTS.map(({to, className, label}) => <Link key={to} to={to} className={'desk-object ' + className}>
          <span>{label}</span>
        </Link>)}
      </nav>
      <div className="desk-journal">
        <section className="couple-page">
          <div className="couple-profiles">
            {avatars?.mine && <Link aria-label="Editar meu avatar" to="/perfil/avatar"><AvatarView config={avatars.mine} scale={2} /></Link>}
            <div>
              <h2>{user.name} &amp; {partner?.name || 'meu amor'}</h2>
              {days !== null && <p><strong>{days}</strong> {days === 1 ? 'dia' : 'dias'} juntos<br/><small>desde {prettyDay(couple.start_date)}</small></p>}
            </div>
            {avatars?.partner && <AvatarView config={avatars.partner} scale={2} />}
          </div>
          <div className="desk-line"><span className={'dot ' + (partnerOnline ? 'on' : '')}/>{partner?.name || 'Seu par'} · {partnerOnline ? 'online' : 'offline'}
            <Link to="/chat">Conversar</Link>
          </div>
        </section>
        <CheckinCard/>
        <LoveTaps partnerName={partner?.name}/>
        <nav className="desk-personal" aria-label="Área pessoal">
          {canOpenCycle({user, partner, cyclePrivacy}) && <Link to="/ciclo"><Icon name="flower" size={18}/> Ciclo</Link>}
          <Link to="/perfil"><Icon name="gear" size={18}/> Perfil</Link>
          <Link to="/mais"><Icon name="map" size={18}/> Índice</Link>
        </nav>
      </div>
    </div>
    {connection !== 'online' && <div className="alert alert-info" role="status">Reconectando ao casal. O chat atualiza ao abrir.</div>}
  </section>
}
