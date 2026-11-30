import {lazy,Suspense,useEffect} from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'

import { useStore } from './store'
import Icon from './components/Icon'
import AvisosAoVivo from './components/AvisosAoVivo'
import Login from './screens/Login'
import Home from './screens/Home'
import Cycle from './screens/Cycle'
import Chat from './screens/Chat'
import More from './screens/More'
import Tasks from './screens/Tasks'
import Moments from './screens/Moments'
import Dates from './screens/Dates'
import Profile from './screens/Profile'
import AvatarEditor from './screens/AvatarEditor'
import Notifications from './screens/Notifications'

function DownloadRetry() {
  return <section className="card" role="alert">
    <h2>Esta tela não carregou</h2>
    <p>Confira a conexão para baixar os arquivos desta tela.</p>
    <button className="btn btn-primary" onClick={()=>window.location.reload()}>Tentar novamente</button>
  </section>
}

function loadScreen(load) {
  return lazy(()=>load().catch(()=>({default:DownloadRetry})))
}

const Games=loadScreen(()=>import('./screens/Games'))
const PetScreen=loadScreen(()=>import('./screens/Pet'))
const House=loadScreen(()=>import('./screens/House'))
const City=loadScreen(()=>import('./screens/City'))
const Shop=loadScreen(()=>import('./screens/Shop'))
const ShapeLab=loadScreen(()=>import('./screens/ShapeLab'))
const HouseLotLab=loadScreen(()=>import('./screens/HouseLotLab'))

function LoadingScreen(){
  return <div className="full-center" role="status" aria-label="Carregando tela"><div className="spinner"/></div>
}

const TABS = [
  { to: '/', icon: 'home', label: 'Início', end: true },
  { to: '/ciclo', icon: 'flower', label: 'Ciclo' },
  { to: '/chat', icon: 'chat', label: 'Chat' },
  { to: '/jogos', icon: 'game', label: 'Jogos' },
  { to: '/pet', icon: 'paw', label: 'Bichinho' },
  { to: '/mais', icon: 'dots', label: 'Mais' },
]

function TabBar() {
  const unread = useStore((s) => s.unread)
  const naoLidas = useStore((s) => s.naoLidas)
  const user = useStore((s) => s.user)
  const privacy = useStore((s) => s.cyclePrivacy)

  // O modulo de ciclo some pra quem nao registra quando ela escolheu nao dividir.
  const hideCycle = !user?.tracks_cycle && privacy?.share === 'nada'
  const tabs = TABS.filter((t) => t.to !== '/ciclo' || !hideCycle)

  return (
    <nav className="tabbar">
      {tabs.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end}>
          <Icon name={tab.icon} size={23} />
          <span>{tab.label}</span>
          {tab.to === '/mais' && unread > 0 && (
            <span className="tab-dot">{unread > 9 ? '9+' : unread}</span>
          )}
          {/* O número de mensagens por ler, na aba do Chat. Antes só existia a
              bolinha de "avisos" na aba Mais, e mensagem nova não aparecia em
              lugar nenhum dentro do app. */}
          {tab.to === '/chat' && naoLidas > 0 && (
            <span className="tab-dot">{naoLidas > 9 ? '9+' : naoLidas}</span>
          )}
        </NavLink>
      ))}
    </nav>
  )
}

function ScrollTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    document.querySelector('.app-main')?.scrollTo(0, 0)
  }, [pathname])
  return null
}

export default function App() {
  const { ready, user, boot } = useStore()

  useEffect(() => {
    boot()
  }, [boot])

  // Bancada sem sessão, somente no servidor de desenvolvimento. Serve para
  // conferir a planta grande e o gesto num viewport de telefone.
  if (import.meta.env.DEV && location.pathname === '/lab-casa') return <Suspense fallback={<LoadingScreen/>}><HouseLotLab/></Suspense>

  if (!ready) {
    return (
      <div className="full-center">
        <div className="spinner" />
      </div>
    )
  }

  if (!user) return <Login />

  return (
    <div className="app-shell">
      <ScrollTop />
      {/* Fora das rotas de proposito: e o que faz o cutucao e a mensagem do
          parceiro chegarem em QUALQUER tela, e nao so na que ouve o evento. */}
      <AvisosAoVivo />
      <main className="app-main">
        <Suspense fallback={<LoadingScreen/>}><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/ciclo/*" element={<Cycle />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/jogos/*" element={<Games />} />
          <Route path="/pet" element={<PetScreen />} />
          <Route path="/mais" element={<More />} />
          <Route path="/casa" element={<House />} />
          <Route path="/cidade" element={<City />} />
          <Route path="/loja" element={<Shop />} />
          <Route path="/tarefas" element={<Tasks />} />
          <Route path="/momentos" element={<Moments />} />
          <Route path="/datas" element={<Dates />} />
          <Route path="/avisos" element={<Notifications />} />
          <Route path="/perfil" element={<Profile />} />
          <Route path="/perfil/avatar" element={<AvatarEditor />} />
          <Route path="/lab" element={<ShapeLab />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes></Suspense>
      </main>
      <TabBar />
    </div>
  )
}
