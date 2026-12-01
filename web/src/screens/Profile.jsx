import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { api, feedback } from '../api'
import Icon from '../components/Icon'
import { useStore } from '../store'
import { disablePush, enablePush, isApple, isStandalone, permission } from '../push'
import { diagnosticarAudio } from '../audioDiag'
import { abrirPergunta, linkParaOChrome } from '../lib/microfone'
import { stamp } from '../lib/dates'

function AmostraDeVoz({ blob }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return <div style={{ marginTop: 12 }}>
    <label htmlFor="amostra-microfone">Ouça sua gravação de teste</label>
    <audio id="amostra-microfone" aria-label="Sua gravação de teste" controls preload="metadata"
      src={src || undefined} style={{ display: 'block', width: '100%', marginTop: 4 }}/>
  </div>
}

function TesteDeConexao() {
  const [resultado, setResultado] = useState('')
  const [ocupado, setOcupado] = useState(false)
  async function testar() {
    setOcupado(true)
    setResultado('')
    try {
      const resposta = await api.get('/api/health', { cache: 'no-store', timeoutMs: 12000 })
      if (resposta?.status !== 'ok') throw Error('Resposta inesperada')
      setResultado('Conexão funcionando.')
    } catch {
      setResultado('Não foi possível conectar. Verifique o sinal e tente novamente.')
    } finally { setOcupado(false) }
  }
  return <div style={{ marginTop: 12 }}>
    <button type="button" className="btn btn-ghost btn-block" disabled={ocupado} onClick={testar}>
      {ocupado ? 'Verificando conexão…' : 'Testar conexão'}
    </button>
    <span className="small" role="status">{resultado}</span>
  </div>
}

export default function Profile() {
  const { user, partner, balance, couple, vapidKey, pushEnabled, logout, refreshMe } = useStore()
  const [status, setStatus] = useState(null)
  // Diagnóstico do microfone: null = nunca rodou, [] = rodando.
  const [audio, setAudio] = useState(null)
  const [testando, setTestando] = useState(false)
  const [amostra, setAmostra] = useState(null)
  // O resultado do botão de liberar: { ok, motivo, passos } ou null.
  const [permissao, setPermissao] = useState(null)
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [profileForm, setProfileForm] = useState({ name: user?.name || '', start_date: couple?.start_date || '' })

  useEffect(() => {
    if (!editing) setProfileForm({ name: user?.name || '', start_date: couple?.start_date || '' })
  }, [user?.name, couple?.start_date, editing])

  async function saveProfile(event) {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      await api.put('/api/couple/profile', { name: profileForm.name })
      await api.put('/api/couple/settings', { start_date: profileForm.start_date })
      await refreshMe()
      setEditing(false)
      setMessage({ kind: 'ok', text: 'Perfil do casal atualizado.' })
    } catch (err) {
      setMessage({ kind: 'error', text: feedback(err, 'Não foi possível concluir. Tente novamente.') })
    }
    setBusy(false)
  }

  async function loadStatus() {
    try {
      setStatus(await api.get('/api/push/status'))
    } catch {
      setStatus(null)
    }
  }

  useEffect(() => {
    loadStatus()
  }, [])

  async function turnOn() {
    setBusy(true)
    setMessage(null)
    try {
      const result = await enablePush(vapidKey)
      setMessage(result.ok
        ? { kind: 'ok', text: 'Notificações ligadas neste aparelho.' }
        : { kind: 'error', text: result.reason })
      await loadStatus()
    } catch {
      setMessage({ kind: 'error', text: 'Não foi possível ligar as notificações. Confira a permissão nos ajustes.' })
    } finally { setBusy(false) }
  }

  async function turnOff() {
    setBusy(true)
    try {
      await disablePush()
      setMessage({ kind: 'ok', text: 'Notificações desligadas neste aparelho.' })
      await loadStatus()
    } catch {
      setMessage({ kind: 'error', text: 'Não foi possível desligar as notificações. Tente novamente.' })
    } finally { setBusy(false) }
  }

  /**
   * Manda um aviso de teste e ESPERA o aparelho confirmar que mostrou.
   *
   * Antes ela dizia "enviado para 1 aparelho(s)" e parava aí — mas isso é o
   * servidor falando do servidor. Quando o dono disse que as notificações não
   * funcionavam em nenhum dos dois celulares, essa mensagem não ajudava em
   * nada: ela some três coisas MUITO diferentes numa frase só.
   *
   *   1. o servidor não tinha aparelho registrado;
   *   2. tinha, mandou, e o serviço de push (Apple/Google) recusou;
   *   3. o serviço aceitou, o aparelho recebeu, e o aviso não apareceu.
   *
   * O terceiro é o mais comum e o mais invisível — e é o único que o servidor
   * não tem como perceber sozinho, porque a Apple responde "aceito" antes de
   * decidir se vai mostrar. Por isso todo push carrega um bilhete (`ack`) que o
   * service worker devolve; agora a tela espera por ele.
   */
  async function sendTest() {
    setBusy(true)
    setMessage({ kind: 'warn', text: 'Enviando…' })
    try {
      const result = await api.post('/api/push/test')
      if (!result.sent) {
        setMessage({
          kind: 'error',
          text: 'O teste não foi entregue. Ligue ou reconecte as notificações neste aparelho.',
        })
        setBusy(false)
        return
      }
      setMessage({ kind: 'warn', text: 'Aviso enviado. Aguardando a confirmação do aparelho…' })

      // Até 10 segundos. O caminho servidor → Apple/Google → aparelho → service
      // worker leva alguns segundos, e no iPhone com a tela apagada leva mais.
      let visto = null
      for (let i = 0; i < 20 && !visto; i++) {
        await new Promise((r) => setTimeout(r, 500))
        const q = await api.get(`/api/push/ack/${result.ack}`).catch(() => null)
        if (q?.conhecido && q.mostrou !== null) visto = q
      }

      if (!visto) {
        setMessage({
          kind: 'error',
          text: 'O aparelho ainda não confirmou o aviso. Confira se as notificações estão permitidas nos ajustes.',
        })
      } else if (visto.mostrou) {
        setMessage({ kind: 'ok', text: 'Chegou e apareceu neste aparelho. Está funcionando.' })
      } else {
        setMessage({
          kind: 'error',
          text: 'O aparelho recebeu o aviso, mas não conseguiu mostrá-lo. Confira os ajustes de notificações.',
        })
      }
    } catch (err) {
      setMessage({ kind: 'error', text: feedback(err, 'Não foi possível concluir. Tente novamente.') })
    }
    setBusy(false)
  }

  const granted = permission() === 'granted'
  const needsHomeScreen = isApple() && !isStandalone()

  return (
    <>
      <h1 className="screen-title">Perfil</h1>

      <div className="card">
        <div className="row between">
          <div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>{user?.name}</div>
            <div className="muted small">com {partner?.name || '—'}</div>
          </div>
          <span className="coins">💗 {balance}</span>
        </div>
        <div style={{ marginTop: 14 }}>
          <Link to="/perfil/avatar" className="btn btn-ghost btn-block">
            Montar meu personagem
          </Link>
          <button className="btn-ghost btn-block" style={{ marginTop: 8 }} onClick={() => setEditing(!editing)}>
            {editing ? 'Cancelar edição' : 'Editar nome e nossa data'}
          </button>
        </div>
      </div>

      {editing && (
        <form className="card tilt-2" onSubmit={saveProfile}>
          <p className="card-title">Nossa história começa aqui</p>
          <label className="field">
            <span>Como você quer aparecer?</span>
            <input value={profileForm.name} minLength={2} maxLength={40}
              onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} />
          </label>
          <label className="field">
            <span>Quando vocês começaram?</span>
            <input type="date" value={profileForm.start_date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setProfileForm({ ...profileForm, start_date: e.target.value })} />
          </label>
          <button className="btn-primary btn-block" disabled={busy || profileForm.name.trim().length < 2}>
            Salvar nossa história
          </button>
        </form>
      )}

      {/* ---------------------------------------------------- notificações */}
      <div className="card">
        <p className="card-title">Notificações neste aparelho</p>

        {message && (
          <div className={`alert alert-${message.kind === 'ok' ? 'ok' : 'error'}`}>
            {message.text}
          </div>
        )}

        {!pushEnabled && (
          <div className="alert alert-info">
            Os avisos estão indisponíveis no momento.
          </div>
        )}

        {needsHomeScreen && (
          <div className="alert alert-info">
            <strong>iPhone:</strong> toque no botão de compartilhar do Safari →{' '}
            <em>Adicionar à Tela de Início</em>, e abra o app pelo ícone. Aberto direto
            no Safari, o iPhone não entrega notificação — não é problema do app, é
            regra da Apple.
          </div>
        )}

        <div className="row wrap" style={{ marginTop: 14, gap: 8 }}>
          {!granted ? (
            <button className="btn-primary grow" onClick={turnOn} disabled={busy}>
              🔔 Ligar notificações
            </button>
          ) : (
            <>
              <button className="btn-ghost grow" onClick={sendTest} disabled={busy}>
                Enviar teste
              </button>
              <button className="btn-ghost" onClick={turnOn} disabled={busy}>
                Reconectar
              </button>
              <button className="btn-danger" onClick={turnOff} disabled={busy}>
                Desligar
              </button>
            </>
          )}
        </div>

        {status?.devices?.length > 0 && (
          <details style={{ marginTop: 14 }}>
            <summary>Aparelhos com notificações</summary>
            {status.devices.map((d) => (
              <div key={d.id} className="row between small" style={{ padding: '5px 0' }}>
                <span>{['iPhone', 'iPad', 'Android', 'PC', 'Mac'].includes(d.label) ? d.label : 'Aparelho'}</span>
                <span className="muted tiny">
                  {d.last_ok_at ? stamp(d.last_ok_at) : 'sem envio ainda'}
                </span>
              </div>
            ))}
          </details>
        )}
      </div>

      <details className="card">
        <summary className="card-title">Ajuda com áudio e conexão</summary>
        <p className="muted small">
          Para testar o microfone, fale por dois segundos. Você pode ouvir a amostra aqui.
          Ela é enviada para verificação e descartada, sem aparecer no chat.
        </p>
        {/* O BOTÃO QUE FAZ A PERGUNTA APARECER.
            Ele existe separado do teste dos sete passos por pedido do dono —
            "ao clicar, abre o modal de permissão igual foi com a câmera e as
            notificações". E é separado por um motivo técnico, não por gosto: é
            o caminho mais curto possível entre o toque e o `getUserMedia`, sem
            nada no meio. Navegador só mostra a pergunta enquanto a ativação
            pelo toque está de pé; qualquer trabalho antes disso é risco. */}
        <button
          className="btn btn-primary btn-block"
          disabled={testando}
          onClick={async () => {
            setPermissao(null)
            const r = await abrirPergunta()
            setPermissao(r)
          }}
        >
          <Icon name="chat" size={16} /> Liberar o microfone
        </button>

        {permissao && (
          <div className={`alert ${permissao.ok ? 'alert-ok' : 'alert-error'}`} style={{ marginTop: 8 }}>
            {permissao.ok ? 'Microfone liberado. Já dá pra mandar áudio no chat.' : permissao.motivo}
            {!permissao.ok && permissao.passos?.length > 0 && (
              <ol className="tiny" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {permissao.passos.map((linha, k) => <li key={k} style={{ marginBottom: 3 }}>{linha}</li>)}
              </ol>
            )}
            {/* O SEGUNDO ANDAR.
                A trava do microfone tem três, e do lado de cá não dá pra saber
                qual é com certeza — só dá pra saber qual é o MAIS provável. Em
                vez de fingir certeza (foi o que fiz antes, e mandou procurar
                uma tela que não existe), a tela mostra o provável primeiro e o
                seguinte logo abaixo, dito como o que é. */}
            {!permissao.ok && permissao.depois?.length > 0 && (
              <>
                <p className="tiny" style={{ margin: '10px 0 0', fontWeight: 700 }}>
                  {permissao.tituloDepois}
                </p>
                <ol className="tiny" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {permissao.depois.map((linha, k) => <li key={k} style={{ marginBottom: 3 }}>{linha}</li>)}
                </ol>
              </>
            )}
            {/* A SAÍDA, em um toque.
                Quando o app está rodando como atalho instalado, o microfone é
                delegado a uma permissão que o atalho não tem — então instrução
                nenhuma resolve DENTRO dele. O que resolve é sair pro Chrome, e
                um `target="_blank"` não sai (o endereço está no escopo do
                próprio app: abre ali mesmo). O `intent:` nomeia o pacote do
                Chrome e sai de verdade. O "copiar o link" fica do lado porque o
                intent depende do Chrome estar instalado. */}
            {!permissao.ok && permissao.abrirNoChrome && (
              <div className="row" style={{ gap: 6, marginTop: 10 }}>
                <a className="btn btn-primary grow" href={linkParaOChrome()}>
                  Abrir no Chrome
                </a>
                <button
                  className="btn btn-ghost"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(location.origin + '/perfil')
                      setPermissao({ ...permissao, copia: 'Link copiado. Cole na barra do Chrome.' })
                    } catch {
                      setPermissao({ ...permissao, copia: 'Não foi possível copiar. Abra o app pelo Chrome.' })
                    }
                  }}
                >
                  Copiar o link
                </button>
              </div>
            )}
            {permissao.copia && <p role="status">{permissao.copia}</p>}
          </div>
        )}

        <button
          className="btn btn-ghost btn-block"
          style={{ marginTop: 8 }}
          disabled={testando}
          onClick={async () => {
            setTestando(true)
            setAudio([])
            setAmostra(null)
            try {
              await diagnosticarAudio(setAudio, setAmostra)
            } catch {
              setAudio([{ ok: false, label: 'teste', detalhe: 'O teste foi interrompido. Tente novamente.' }])
            } finally {
              setTestando(false)
            }
          }}
        >
          <Icon name="chat" size={16} /> {testando ? 'Testando…' : 'Testar o microfone'}
        </button>

        {amostra && <AmostraDeVoz blob={amostra} />}
        <TesteDeConexao />
        {audio && !testando && <div role="status" className="small">
          {audio.some(step => !step.ok)
            ? audio.filter(step => !step.ok).map(step => <div key={step.label}>
                <p>{step.detalhe}</p>
                {step.passos?.length > 0 && <ol>{step.passos.map((text, i) => <li key={i}>{text}</li>)}</ol>}
              </div>)
            : 'Gravação e envio de teste concluídos.'}
        </div>}
      </details>

      <div className="card">
        <p className="card-title">Nós dois</p>
        <div className="row between small">
          <span className="muted">Começamos em</span>
          <span>{couple?.start_date || '—'}</span>
        </div>
        <div style={{ marginTop: 12 }}>
          <Link to="/datas" className="btn btn-ghost btn-block">
            📅 Datas importantes
          </Link>
        </div>
      </div>

      <button className="btn-danger btn-block" onClick={logout}>
        Sair
      </button>
    </>
  )
}
