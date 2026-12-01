import { useCallback, useEffect, useRef, useState } from 'react'

import { Link, useInRouterContext } from 'react-router-dom'
import { useSomJogo } from '../useSomJogo'
import { api } from '../api'
import Icon from '../components/Icon'
import BallGameView from '../world/ballGameView.jsx'
import PetRunner from '../render/PetRunner'
import { aoMudarMudo, definirMudo, estaMudo, definirGanhoJogos, lerGanhoJogos } from '../jogoAudio'
import GameCozinha from './GameCozinha'
import GameMemoria from './GameMemoria'
import GameNaval from './GameNaval'
import useRelogioJogoPet from './useRelogioJogoPet'

/**
 * Os jogos do bichinho.
 *
 * A tela é uma casca só: escolhe o jogo, cuida da tela cheia e conversa com o
 * servidor no fim da partida. A mecânica de cada jogo mora com ele.
 *
 * **Tela cheia, e por que são dois caminhos.** No Android o navegador tem a API
 * de tela cheia de verdade (`requestFullscreen`), que some com a barra do
 * sistema. No iPhone essa API **não existe** fora de vídeo — pedir lá devolve
 * erro e, se o código dependesse só dela, o botão não faria nada e ninguém
 * saberia por quê. Então o modo cheio é sempre uma sobreposição de CSS (isso
 * funciona nos dois), e a API nativa entra COMO EXTRA quando existe. Mesma
 * lição já registrada sobre o push no iOS: recurso do iPhone que falha calado
 * precisa de caminho próprio, não de um `try` mudo.
 */

const SPOTS = [
  [10, 22], [65, 17], [35, 54], [76, 60], [14, 68], [52, 31],
  [25, 40], [70, 43], [42, 15], [8, 48], [82, 29], [48, 67],
]

const intervaloBolinha = pontos => Math.max(420, 900 - pontos * 28)

const ABAS = [
  ['corrida', 'Corrida'], ['bolinha', 'Bolinha'], ['memoria', 'Memória'],
  ['naval', 'Naval'], ['cozinha', 'Cozinha'],
]

function LinkJogo({ to, ...props }) {
  const temRouter = useInRouterContext()
  return temRouter ? <Link to={to} {...props} /> : <a href={to} {...props} />
}

export default function Games({ gameCode } = {}) {
  const [pet, setPet] = useState(null)
  const [carregouPet, setCarregouPet] = useState(false)
  const [status, setStatus] = useState(null)
  const [sending, setSending] = useState(false)
  const [aba, setJogo] = useState('corrida')
  const direto = ABAS.some(([code]) => code === gameCode)
  const jogo = direto ? gameCode : aba
  const [cheia, setCheia] = useState(false)
  // O mudo vale pro app todo e vive no aparelho (ver `jogoAudio.js`). O estado
  // aqui existe só pra redesenhar o botão: quem guarda é o `localStorage`, senão
  // sair da tela de jogos esqueceria a escolha.
  const [mudo, setMudo] = useState(estaMudo)
  const [ganho, setGanho] = useState(lerGanhoJogos)
  useEffect(() => {
    const off = aoMudarMudo(setMudo)
    const sincronizar = () => setMudo(estaMudo())
    window.addEventListener('storage', sincronizar)
    return () => { off(); window.removeEventListener('storage', sincronizar) }
  }, [])
  const casco = useRef(null)

  // bolinha
  const relogio = useRelogioJogoPet(jogo === 'bolinha')
  const { fase, tempo, jogando } = relogio
  const som = useSomJogo('bolinha', jogo === 'bolinha' && fase !== 'pausado')
  const playing = fase === 'jogando'
  const [time, setTime] = useState(20)
  const [score, setScore] = useState(0)
  const [combo, setCombo] = useState(0)
  const [lives, setLives] = useState(3)
  const [target, setTarget] = useState(0)
  const proximaTroca = useRef(0)
  const bolaRef = useRef(null)
  // O identificador DA PARTIDA. Vai junto do placar pra que o toque duplo no
  // fim nao pague duas vezes pela mesma partida — agora que toda partida paga,
  // essa diferenca virou dinheiro.
  const partidaId = useRef('')
  const sent = useRef(false)
  const caught = useRef(false)

  useEffect(() => {
    api.get('/api/pet')
      .then((x) => setPet(x.pet))
      .catch(() => setPet(null))
      .finally(() => setCarregouPet(true))
  }, [])
  useEffect(() => {
    if (!playing) return
    bolaRef.current?.focus({ preventScroll: true })
  }, [playing])
  useEffect(() => {
    if (!playing) return
    let id
    function atualizar() {
      if (!jogando()) return
      const agora = tempo()
      setTime(Math.max(0, 20 - Math.floor(agora / 1000)))
      if (agora >= 20000) return
      if (agora >= proximaTroca.current) {
        if (!caught.current) {
          setLives(v => Math.max(0, v - 1))
          setCombo(0)
          som('escapou')
        }
        caught.current = false
        setTarget(v => (v + 3 + Math.floor(Math.random() * 5)) % SPOTS.length)
        proximaTroca.current = agora + intervaloBolinha(score)
      }
      const atraso = Math.min(1000 - agora % 1000, proximaTroca.current - agora)
      id = setTimeout(atualizar, Math.ceil(atraso))
    }
    atualizar()
    return () => clearTimeout(id)
  }, [playing, score, jogando, tempo])

  useEffect(() => {
    if (fase === 'pronto' || sent.current || (time > 0 && lives > 0 && score < 12)) return
    sent.current = true
    som(score >= 12 ? 'vitoria' : 'fim')
    guardarResultado('bolinha', score, Math.max(5000, Math.min(20000, relogio.encerrar())), partidaId.current)
  }, [time, lives, score, fase])

  // ---------------------------------------------------------------- tela cheia
  const sair = useCallback(() => {
    setCheia(false)
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
  }, [])

  function alternarCheia() {
    if (cheia) { sair(); return }
    setCheia(true)
    // O extra do Android. `catch` vazio de propósito e comentado: no iPhone
    // isto SEMPRE falha, e não é erro — a sobreposição de CSS acima já entregou
    // a tela cheia. O que não pode é o app pintar um erro vermelho por causa
    // de um recurso que nem devia estar sendo esperado ali.
    casco.current?.requestFullscreen?.().catch(() => {})
  }

  useEffect(() => {
    if (!cheia) return
    // Saindo pelo botão do navegador ou pelo Esc, a sobreposição tem que sair
    // junto — senão o app fica preso numa tela cheia falsa, sem barra de menu.
    const sync = () => { if (!document.fullscreenElement) setCheia(false) }
    const esc = (e) => { if (e.key === 'Escape') sair() }
    document.addEventListener('fullscreenchange', sync)
    window.addEventListener('keydown', esc)
    document.body.classList.add('sem-rolagem')
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      window.removeEventListener('keydown', esc)
      document.body.classList.remove('sem-rolagem')
    }
  }, [cheia, sair])

  function start() {
    setScore(0); setCombo(0); setLives(3)
    setTarget(Math.floor(Math.random() * SPOTS.length))
    setTime(20); setStatus(null)
    sent.current = false; caught.current = true
    proximaTroca.current = intervaloBolinha(0)
    partidaId.current = `b${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    relogio.iniciar()
    som('inicio')
  }
  function hit() {
    if (!jogando() || tempo() >= 20000 || lives === 0 || score >= 12) return
    caught.current = true
    proximaTroca.current = tempo() + intervaloBolinha(score + 1)
    setScore((v) => Math.min(12, v + 1))
    setCombo((v) => v + 1)
    setTarget((v) => (v + 5) % SPOTS.length)
    som('pegar')
  }

  async function guardarResultado(game, pontos, duracao, matchId) {
    setSending(true)
    try {
      const r = await api.post('/api/pet/game', { game, score: pontos, duration_ms: duracao, match_id: matchId })
      setPet(r.pet)
      const unidade = game === 'corrida' ? 'petisco' : 'ponto'
      const confirmado = r.score ?? pontos
      const placar = `${confirmado} ${unidade}${confirmado === 1 ? '' : 's'}!`
      const premio = r.coins ? `Vocês ganharam ${r.coins} Corações.` : `${r.pet.name} ficou mais feliz.`
      setStatus({ game, kind: 'ok', text: `${placar} ${premio}` })
    } catch (e) {
      setStatus({ game, kind: e.status === 409 ? 'warn' : 'error', text: e.message })
    }
    setSending(false)
  }

  // A guarda do bichinho vale so pros jogos DELE. Memoria e batalha naval nao
  // dependem de bichinho nenhum, e barrar os dois atras dessa tela deixava a aba
  // "Jogos" inteira inutil pra quem ainda nao adotou.
  const precisaDoPet = jogo === 'corrida' || jogo === 'bolinha'
  const semPet = !pet || !pet.chosen
  if (precisaDoPet && !carregouPet) return <div className="full-center"><div className="spinner" /></div>

  const [left, top] = SPOTS[target]
  // O que impede de jogar agora e a ENERGIA, nao mais um descanso de relogio.
  // Um bloqueio de dois minutos sem nada pra fazer no meio so irrita; energia
  // baixa e um estado que aparece na barra e que da pra resolver cuidando dele.
  const energia = pet?.stats?.energy ?? 100
  const cansado = energia < 8
  const titulos = {
    corrida: 'Corrida', bolinha: 'Bolinha', memoria: 'Memória',
    naval: 'Batalha naval', cozinha: 'Cozinha do Amor',
  }

  const corrida = pet && (!direto || jogo === 'corrida') && (energia < 10
    ? (
      <div className="card center">
        <Icon name="paw" size={40} />
        <h2>{pet.name} está cansado</h2>
        <p className="muted small">
          Correr gasta energia, e ele está no fim dela. Dê comida ou deixe ele
          descansar um pouco — daqui a pouco volta a valer.
        </p>
      </div>
    )
    : <PetRunner pet={pet} ativo={jogo === 'corrida'} enviando={sending} telaCheia={cheia}
        aoComecar={() => setStatus(null)}
        aoTerminar={(pontos, ms, id) => guardarResultado('corrida', pontos, ms, id)} />)

  const bolinha = pet && (
    <>
      <BallGameView pet={pet} enabled={!cansado} playing={playing} paused={fase === 'pausado'}
        score={score} combo={combo} lives={lives} time={time} target={target} left={left} top={top}
        tempo={tempo} deadline={proximaTroca} interval={intervaloBolinha(score)} ballRef={bolaRef} hit={hit} fullScreen={cheia} />
      <button className="btn btn-primary btn-block" disabled={sending || cansado}
        onClick={playing ? relogio.pausar : fase === 'pausado' ? relogio.continuar : start}>
        <Icon name="game" size={18} />
        {sending ? 'Guardando...' : cansado ? 'Cansado demais — dê comida ou deixe descansar' : playing ? 'Pausar bolinha' : fase === 'pausado' ? 'Continuar bolinha' : 'Começar aventura'}
      </button>
    </>
  )

  /** O conteudo da aba escolhida. Só os jogos do bichinho exigem bichinho. */
  function conteudo() {
    if (precisaDoPet && semPet) {
      return (
        <div className="card center">
          <Icon name="paw" size={44} />
          <h1>Primeiro escolham o bichinho</h1>
          <p className="muted small">
            Escolham um bichinho para jogar corrida e bolinha. Memória, naval e cozinha estão disponíveis agora.
          </p>
          <LinkJogo className="btn btn-primary" to="/pet">Escolher bichinho</LinkJogo>
          {!direto && <LinkJogo className="btn btn-ghost" to="/jogos">Voltar ao fliperama</LinkJogo>}
        </div>
      )
    }
    if (jogo === 'corrida') return null
    if (jogo === 'bolinha') {
      return (
        <>
          {!cheia && (
            <p className="muted small">
              Toque na bolinha ou aperte Enter quando ela estiver em foco.
              Faça 12 pontos em até 20 segundos. Três erros encerram a rodada.
            </p>
          )}
          {bolinha}
        </>
      )
    }
    if (jogo === 'memoria') return <GameMemoria telaCheia={cheia} />
    if (jogo === 'cozinha') return <GameCozinha telaCheia={cheia} />
    return <GameNaval telaCheia={cheia} />
  }

  return (
    <div data-game-audio ref={casco} className={cheia ? 'jogo-cheio' : undefined}>
      <div className="row between">
        {cheia ? (
          <strong className="jogo-cheio-titulo">{titulos[jogo]}</strong>
        ) : (
          <h1 className="screen-title">{titulos[jogo]}</h1>
        )}
        {/* A naval voltou pra tela cheia como os outros: agora e UM tabuleiro
            grande por vez (o mar do outro) com a sua frota de minimapa, entao
            ela cabe na sobreposicao e nao depende mais de rolar a pagina. */}
        <div className="row" style={{ gap: 6 }}>
          <input type="range" min="0" max="100" step="1" value={Math.round(ganho * 100)}
            style={{ width: 'clamp(44px, 10vw, 80px)' }} disabled={mudo}
            aria-label="Volume dos jogos" aria-valuetext={Math.round(ganho * 100) + '%'}
            onChange={e => { const valor = Number(e.target.value) / 100; definirGanhoJogos(valor); setGanho(valor) }} />
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => definirMudo(!estaMudo())}
            aria-pressed={mudo}
            title={mudo ? 'Ligar o som' : 'Desligar o som'}
            aria-label={mudo ? 'Ligar o som' : 'Desligar o som'}
          >
            <Icon name={mudo ? 'mudo' : 'som'} size={16} />
          </button>
          <button className="btn btn-sm btn-ghost" onClick={alternarCheia}>
            <Icon name={cheia ? 'check' : 'game'} size={15} />
            {cheia ? 'Sair' : 'Tela cheia'}
          </button>
        </div>
      </div>

      {direto && <LinkJogo className="btn btn-ghost" to="/jogos">Voltar ao fliperama</LinkJogo>}
      {!direto && !cheia && (
        <div className="vista-tabs jogos-tabs">
          {ABAS.map(([code, nome]) => (
            <button
              key={code}
              className={jogo === code ? 'active' : ''}
              onClick={() => setJogo(code)}
            >
              {nome}
            </button>
          ))}
        </div>
      )}

      {status?.game === jogo && <p role="status" className={`notice ${status.kind}`}>{status.text}</p>}
      {!semPet && (!direto || jogo === 'corrida') && (
        <div style={{ display: jogo === 'corrida' ? 'contents' : 'none' }}>
          {!cheia && <p className="muted small">Pule pedras e troncos. Abaixe para passar por galhos e abelhas.</p>}
          {corrida}
        </div>
      )}
      {conteudo()}
    </div>
  )
}
