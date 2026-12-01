import {lazy,Suspense,useEffect} from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'

import { useStore } from './store'
import Icon from './components/Icon'
import AvisosAoVivo from './components/AvisosAoVivo'
import Login from './screens/Login'
import Home from './screens/Home'
import Arcade, { ArcadeGame } from './screens/Arcade'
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

function WorldHeader() {
  const coupleName = useStore(s => s.couple?.name)
  const homeName = coupleName && coupleName !== 'Nosso app' ? coupleName : 'Nosso lugar'
  const unread = useStore(s => s.unread)
  const messages = useStore(s => s.naoLidas)
  return <header className="world-header">
    <nav aria-label="Navegação principal" className="world-header-inner">
      <NavLink to="/casa" className="world-brand" aria-label={homeName + ', voltar à casa'}>
        <span className="world-seal"><Icon name="home" size={20}/></span>
        <span>{homeName}</span>
      </NavLink>
      <div className="world-utilities">
        <NavLink to="/nos" aria-label="Nossa escrivaninha" title="Nossa escrivaninha"><Icon name="calendar" size={19}/><span>Escrivaninha</span></NavLink>
        <NavLink to="/chat" aria-label={messages ? `Chat, ${messages} por ler` : 'Chat'} title="Chat"><Icon name="chat" size={20}/>{messages > 0 && <b>{messages > 9 ? '9+' : messages}</b>}</NavLink>
        <NavLink to="/avisos" aria-label={unread ? `Avisos, ${unread} por ler` : 'Avisos'} title="Avisos"><Icon name="bell" size={20}/>{unread > 0 && <b>{unread > 9 ? '9+' : unread}</b>}</NavLink>
      </div>
    </nav>
  </header>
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
  const { pathname } = useLocation()
  const wide = ['/', '/casa', '/cidade', '/pet', '/loja', '/nos', '/momentos', '/jogos'].includes(pathname.split('/').slice(0, 2).join('/'))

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
      <WorldHeader />
      <main className={wide ? 'app-main world-wide' : 'app-main'} id="principal">
        <Suspense fallback={<LoadingScreen/>}><Routes>
          <Route path="/" element={<Navigate to="/casa" replace />} />
          <Route path="/nos" element={<Home />} />
          <Route path="/ciclo/*" element={<Cycle />} />
          <Route path="/chat" element={<Chat />} />
          <Route path="/jogos" element={<Arcade />} />
          <Route path="/jogos/:jogo" element={<ArcadeGame Games={Games} />} />
          <Route path="/jogos/*" element={<Navigate to="/jogos" replace />} />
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

    </div>
  )
}
