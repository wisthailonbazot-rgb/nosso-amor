import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { api } from '../api'
import Icon from '../components/Icon'
import { useStore } from '../store'
import { diagnose, disablePush, enablePush, isApple, isStandalone, permission } from '../push'
import { diagnosticarAudio, ondeEstamos } from '../audioDiag'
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
    const inicio = performance.now()
    try {
      const resposta = await api.get('/api/health', { cache: 'no-store', timeoutMs: 12000 })
      if (resposta?.status !== 'ok') throw Error('Resposta inesperada')
      setResultado(`O servidor respondeu em ${Math.round(performance.now() - inicio)} ms nesta rede.`)
    } catch {
      setResultado('O servidor não respondeu nesta rede. Verifique o sinal e tente novamente.')
    } finally { setOcupado(false) }
  }
  return <div style={{ marginTop: 12 }}>
    <button type="button" className="btn btn-ghost btn-block" disabled={ocupado} onClick={testar}>
      {ocupado ? 'Verificando conexão…' : 'Testar conexão com o servidor'}
    </button>
    <span className="small" role="status">{resultado}</span>
  </div>
}

export default function Profile() {
  const { user, partner, balance, couple, vapidKey, pushEnabled, logout, refreshMe } = useStore()
  const [status, setStatus] = useState(null)
  const [report, setReport] = useState(() => diagnose())
  // Diagnóstico do microfone: null = nunca rodou, [] = rodando.
  const [audio, setAudio] = useState(null)
  const [testando, setTestando] = useState(false)
  const [amostra, setAmostra] = useState(null)
  // Os detalhes do aparelho passaram a incluir o ESTADO GUARDADO da permissão,
  // que só se lê por Promise — então viraram estado em vez de chamada no render.
  const [detalhes, setDetalhes] = useState(null)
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
      setMessage({ kind: 'error', text: err.message })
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
    const result = await enablePush(vapidKey)
    setReport(diagnose())
    setMessage(
      result.ok
        ? { kind: 'ok', text: 'Notificações ligadas neste aparelho.' }
        : { kind: 'error', text: result.reason }
    )
    await loadStatus()
    setBusy(false)
  }

  async function turnOff() {
    setBusy(true)
    await disablePush()
    setReport(diagnose())
    setMessage({ kind: 'ok', text: 'Notificações desligadas neste aparelho.' })
    await loadStatus()
    setBusy(false)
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
          text: result.skipped
            || 'Nenhum aparelho registrado para você. Ligue as notificações neste aparelho primeiro.',
        })
        setBusy(false)
        return
      }
      setMessage({ kind: 'warn', text: 'O serviço de push aceitou. Esperando o aparelho mostrar…' })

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
          text: 'O serviço de push aceitou, mas o aparelho não respondeu em 10s. '
            + 'No iPhone, o app precisa estar aberto pela Tela de Início (não pelo Safari). '
            + 'Se estiver, me diga que aparece aqui — é do lado do aparelho, não do servidor.',
        })
      } else if (visto.mostrou) {
        setMessage({ kind: 'ok', text: 'Chegou e apareceu neste aparelho. Está funcionando.' })
      } else {
        setMessage({
          kind: 'error',
          text: `O aparelho recebeu, mas não conseguiu mostrar o aviso${visto.erro ? `: ${visto.erro}` : '.'}`,
        })
      }
    } catch (err) {
      setMessage({ kind: 'error', text: err.message })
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
            O servidor está sem chave de notificação configurada. Nenhum aviso será
            entregue até isso ser definido no deploy.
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

        <ul className="check-list">
          {report.items.map((item) => (
            <li key={item.label}>
              <span className={`check-mark ${item.ok ? 'yes' : 'no'}`}>
                {item.ok ? '✓' : '!'}
              </span>
              <span>
                {item.label}
                {item.hint && <div className="muted tiny">{item.hint}</div>}
              </span>
            </li>
          ))}
        </ul>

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
          <div style={{ marginTop: 14 }}>
            <p className="card-title" style={{ marginBottom: 6 }}>
              Aparelhos registrados
            </p>
            {status.devices.map((d) => (
              <div key={d.id} className="row between small" style={{ padding: '5px 0' }}>
                <span>{d.label}</span>
                <span className="muted tiny">
                  {d.last_ok_at ? stamp(d.last_ok_at) : 'sem envio ainda'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ------------------------------------------------- microfone e áudio
          Existe pelo mesmo motivo do diagnóstico de push logo acima: gravar
          áudio depende de sete coisas em sequência, e quase todas falham do
          mesmo jeito — nada acontece. Sem isto, "não funciona" é um chute entre
          HTTPS, permissão, formato, gravação vazia, envio e reprodução. */}
      <div className="card">
        <p className="card-title">Áudio neste aparelho</p>
        <p className="muted small">
          Toque em <strong>Testar o microfone</strong> e fale por dois segundos.
          Você pode ouvir a gravação aqui. O servidor confere o arquivo de teste
          e o descarta. Para verificar os dados móveis, desligue o Wi-Fi e toque
          em <strong>Testar conexão com o servidor</strong>.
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
            setDetalhes(await ondeEstamos())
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
                      setMessage('Link copiado. Cola na barra do Chrome.')
                    } catch {
                      setMessage(location.origin + '/perfil')
                    }
                  }}
                >
                  Copiar o link
                </button>
              </div>
            )}
            {!permissao.ok && permissao.erro && (
              <p className="tiny" style={{ margin: '8px 0 0', opacity: 0.7 }}>
                <code>{permissao.resumo || permissao.erro}</code>
              </p>
            )}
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
            } finally {
              setDetalhes(await ondeEstamos())
              setTestando(false)
            }
          }}
        >
          <Icon name="chat" size={16} /> {testando ? 'Testando…' : 'Testar o microfone'}
        </button>

        {amostra && <AmostraDeVoz blob={amostra} />}
        <TesteDeConexao />
        {audio && audio.length > 0 && (
          <div style={{ marginTop: 10 }}>
            {audio.map((item, i) => (
              <div key={i} className="row" style={{ gap: 8, padding: '4px 0' }}>
                <span aria-hidden="true">{item.ok ? '✅' : '❌'}</span>
                <div className="grow">
                  <div className="small">{item.label}</div>
                  {item.detalhe && <div className="muted tiny">{item.detalhe}</div>}
                  {/* Quando o conserto está FORA do app — o caso da permissão
                      bloqueada, em que o navegador não pergunta mais — o passo
                      traz o caminho de volta, e ele aparece aqui. Sem isso a
                      pessoa fica tocando no botão esperando uma pergunta que
                      não vem mais. */}
                  {item.passos?.length > 0 && (
                    <ol className="tiny" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                      {item.passos.map((linha, k) => <li key={k} style={{ marginBottom: 3 }}>{linha}</li>)}
                    </ol>
                  )}
                </div>
              </div>
            ))}
            {!testando && (
              <p className="muted tiny" style={{ marginTop: 6 }}>
                {audio.every((x) => x.ok)
                  ? 'Gravação e envio de teste concluídos.'
                  : 'Parou no passo marcado com ❌. É esse o motivo.'}
              </p>
            )}
          </div>
        )}

        {detalhes && !testando && (
          <details style={{ marginTop: 8 }}>
            <summary className="muted tiny">Detalhes do aparelho</summary>
            <pre className="muted tiny" style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>
              {Object.entries(detalhes || {})
                .map(([k, v]) => `${k}: ${v}`)
                .join('\n')}
            </pre>
          </details>
        )}
      </div>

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
