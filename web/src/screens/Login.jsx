import { useEffect, useState } from 'react'

import Icon from '../components/Icon'
import { api, feedback } from '../api'
import { useStore } from '../store'

export default function Login() {
  const login = useStore((s) => s.login)
  const [config, setConfig] = useState(null)
  const [slug, setSlug] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .get('/api/config')
      .then((data) => {
        setConfig(data)
        // Sao duas pessoas: nao faz sentido digitar login. Escolhe no botao.
        if (data.users.length === 1) setSlug(data.users[0].slug)
      })
      .catch(() => setError('Não foi possível carregar os perfis. Confira sua conexão.'))
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (!slug) return setError('Escolha quem está entrando.')
    setBusy(true)
    setError('')
    try {
      await login(slug, password)
    } catch (err) {
      setError(feedback(err, 'Não foi possível entrar. Tente novamente.'))
      setBusy(false)
    }
  }

  return (
    <div className="arrival-screen"><div className="login-wrap">
      <div className="arrival-seal"><Icon name="home" size={26}/></div>
      <h1 className="center">
        {config?.app_name || 'Nosso app'}
      </h1>
      {import.meta.env.VITE_PERSONAL_ALBUM_URL &&
        <p className="center"><a className="btn-primary" rel="noreferrer" href={import.meta.env.VITE_PERSONAL_ALBUM_URL}>Abrir meu álbum pessoal</a></p>}
      <p className="center muted small" style={{ marginTop: 0, marginBottom: 26 }}>
        {import.meta.env.VITE_PERSONAL_ALBUM_URL ? 'Para jogar na prévia, escolha um perfil de teste.' : 'Quem está chegando?'}
      </p>
      {error && <div className="alert alert-error">{error}</div>}

      {!config && error && <button type="button" className="btn-ghost btn-block" onClick={() => window.location.reload()}>Tentar novamente</button>}
      <form onSubmit={submit}>
        {config?.users?.length > 1 && (
          <div className="who-grid">
            {config.users.map((u) => (
              <button
                type="button"
                key={u.slug}
                aria-pressed={slug === u.slug}
                className={`who ${slug === u.slug ? 'selected' : ''}`}
                onClick={() => setSlug(u.slug)}
              >
                {u.name}
              </button>
            ))}
          </div>
        )}

        <label className="field">
          <span>Senha</span>
          <input
            type="password"
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
            placeholder="sua senha"
          />
        </label>

        <button className="btn-primary btn-block" disabled={busy || !slug || !password}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </div></div>
  )
}
