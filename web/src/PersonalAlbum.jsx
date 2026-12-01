import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from './store'
import Login from './screens/Login'
import ErrorBoundary from './components/ErrorBoundary'
import AdventureAlbum from './components/album/AdventureAlbum'
import './personalAlbum.css'

function PersonalAlbum() {
  const user = useStore(state => state.user)
  const ready = useStore(state => state.ready)
  const logout = useStore(state => state.logout)

  useEffect(() => {
    useStore.getState().boot()
    const sessionChanged = event => {
      if (!event.key || event.key === 'casal.token') location.reload()
    }
    window.addEventListener('storage', sessionChanged)
    return () => window.removeEventListener('storage', sessionChanged)
  }, [])

  if (!ready) return <p role="status" className="center">Abrindo seu álbum…</p>
  if (!user) return <Login />
  return <div className="app-shell">
    <main className="app-main world-wide" id="principal">
      <header className="row between">
        <h1 className="screen-title">Álbum de {user.name}</h1>
        <button className="btn-plain" onClick={logout}>Sair</button>
      </header>
      <AdventureAlbum key={user.id} />
    </main>
  </div>
}

createRoot(document.getElementById('root')).render(<ErrorBoundary><PersonalAlbum /></ErrorBoundary>)
