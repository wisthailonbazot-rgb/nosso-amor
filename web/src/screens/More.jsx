import { Link } from 'react-router-dom'

import { canOpenCycle, useStore } from '../store'
import Icon from '../components/Icon'

const LINKS = [
  { to: '/nos', icon: 'calendar', label: 'Nossa escrivaninha', hint: 'Álbum, agenda e tarefas do casal' },
  { to: '/jogos', icon: 'game', label: 'Fliperama', hint: 'Jogos do bairro' },
  { to: '/pet', icon: 'paw', label: 'Jardim', hint: 'Visitar os animais' },
  { to: '/cidade', icon: 'map', label: 'Cidade do casal', hint: 'Andar pelas ruas e visitar cada lugar' },
  { to: '/casa', icon: 'sofa', label: 'Nossa casa', hint: 'Decorar o cômodo juntos' },
  { to: '/loja', icon: 'bag', label: 'Loja', hint: 'Roupas, móveis e coisas do bichinho' },
  { to: '/tarefas', icon: 'check', label: 'Tarefas', hint: 'Missões que valem corações' },
  { to: '/momentos', icon: 'camera', label: 'Momentos', hint: 'Nosso mural' },
  { to: '/datas', icon: 'calendar', label: 'Datas importantes', hint: 'Com lembrete' },
  { to: '/ciclo', icon: 'flower', label: 'Ciclo', hint: 'Calendário do ciclo' },
  { to: '/avisos', icon: 'bell', label: 'Avisos', hint: 'O que já foi notificado' },
  { to: '/perfil', icon: 'gear', label: 'Perfil e notificações', hint: '' },
]

export default function More() {
  const unread = useStore((s) => s.unread)
  const cycleVisible = useStore(canOpenCycle)
  return (
    <>
      <h1 className="screen-title">Índice do bairro</h1>
      <div className="world-index">
        {LINKS.filter(link => link.to !== '/ciclo' || cycleVisible).map((link) => (
          <Link key={link.to} to={link.to} className="card tight" style={{ textDecoration: 'none', color: 'inherit', marginBottom: 0 }}>
            <div className="row">
              <Icon name={link.icon} size={22} />
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{link.label}</div>
                {link.hint && <div className="muted tiny">{link.hint}</div>}
              </div>
              {link.to === '/avisos' && unread > 0 && (
                <span className="pill" style={{ background: 'var(--pink)', color: '#fff' }}>
                  {unread}
                </span>
              )}
              <span className="muted">›</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  )
}
