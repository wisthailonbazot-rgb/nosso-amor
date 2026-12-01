import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useSomJogo } from '../useSomJogo'
import { advanceRunner, tickRunner, IMPULSO, VEL_INICIAL, TETO_PONTOS, PET_X, nascer } from '../world/runnerPhysics.js'
import { useRunnerSurface, surfaceStyle } from '../world/runnerSurface.jsx'
import './PetRunner.css'
import { Painter } from './pixel'
import { drawPet } from './PetCanvas'
import useRelogioJogoPet from '../screens/useRelogioJogoPet'

// The track simulation is shared between the GPU surface and the Lite painter.
// The HUD and the server receive only lives, awarded points and active time.
const LARGURA_ARTE = 320  // largura da arte, em pixels de canvas; a ALTURA acompanha
const ALTURA_MIN = 120
const ALTURA_MAX = 340
const CHAO_DO_FUNDO = 32  // o chão fica sempre a esta distância da borda de baixo
/** Quanto o dedo precisa andar pra virar gesto, em pixels de tela. */
const GESTO_MIN = 22

// O bichinho na pista: desenhado direto neste tamanho, sem redução.
//
// Cresceu junto com a altura da pista, e os dois têm que andar juntos: o pulo
// sobe uns 49 px (IMPULSO²/2·GRAVIDADE), então um bichinho maior numa pista
// baixa bate a cabeça no topo do quadro e some pela borda no ponto mais alto do
// salto — justamente quando a pessoa está olhando pra ele.
const PET_L = 84
const PET_A = 72
const PET_ESCALA = PET_A / 108
export default function PetRunner({ pet, aoComecar, aoTerminar, telaCheia = false, ativo = true, enviando = false }) {
  const quadroRef = useRef(null)
  const canvasRef = useRef(null)
  const jogoRef = useRef(null)
  const relogio = useRelogioJogoPet(ativo)
  const pausado = relogio.fase === 'pausado'
  const som = useSomJogo('corrida', ativo && !pausado)
  const [placar, setPlacar] = useState({ pontos: 0, vidas: 3, rodando: false })
  const [fim, setFim] = useState(null)
  const [dim, setDim] = useState({ w: LARGURA_ARTE, h: 150, chao: 150 - CHAO_DO_FUNDO })

  const view = useRunnerSurface('runner', ativo, ativo && relogio.fase === 'jogando', () => ({
    state: jogoRef.current, petX: PET_X, pet, ms: relogio.tempo(),
  }))

  // ---------------------------------------------------------------- tamanho
  //
  // A LARGURA da arte é fixa e a ALTURA é que acompanha o quadro. Poderia ser o
  // contrário, e na primeira versão era — deu errado por dois motivos, os dois
  // medidos na bancada:
  //
  //  1. **pixel deixava de ser quadrado.** Em tela cheia o quadro ficou 942×723
  //     (proporção 1,30) enquanto a arte saía 240×150 (proporção 1,60). Com o
  //     canvas esticado a 100% nos dois eixos, cada pixel virava 3,9 de largura
  //     por 4,8 de altura. É exatamente a "listra" contra a qual eu tinha
  //     escrito o comentário aqui — e caí nela mesmo assim;
  //  2. **mudava a dificuldade.** A distância entre obstáculos é contada em
  //     pixels de arte. Pista mais estreita = menos tempo de reação, então o
  //     jogo ficaria mais difícil em tela cheia sem ninguém ter pedido.
  //
  // Com a largura travada em 320, os dois somem: a dificuldade é sempre a mesma
  // e a altura só acrescenta céu. O chão fica ancorado na borda de baixo.
  useLayoutEffect(() => {
    const quadro = quadroRef.current
    if (!quadro) return
    const medir = () => {
      const caixa = quadro.getBoundingClientRect()
      if (!caixa.width || !caixa.height) return
      const altura = Math.max(
        ALTURA_MIN,
        Math.min(ALTURA_MAX, Math.round(LARGURA_ARTE * (caixa.height / caixa.width)))
      )
      setDim({ w: LARGURA_ARTE, h: altura, chao: altura - CHAO_DO_FUNDO })
    }
    medir()
    const obs = new ResizeObserver(medir)
    obs.observe(quadro)
    return () => obs.disconnect()
  }, [telaCheia])

  function comecar() {
    aoComecar?.()
    jogoRef.current = {
      distancia: 0, simTime: 0, saldo: 0,
      y: 0,              // altura acima do chão
      vy: 0,
      noAr: false,
      vel: VEL_INICIAL,
      coisas: [nascer(dim.w + 40, 'pedra')],
      // Distância até criar o segundo objeto na borda direita da pista.
      proxima: 150,
      pontos: 0,
      vidas: 3,
      partidaId: `c${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rodando: true,
      piscando: 0,
      abaixado: 0,   // quadros restantes agachado
    }
    setFim(null)
    relogio.iniciar()
    quadroRef.current.focus({ preventScroll: true })
    setPlacar({ pontos: 0, vidas: 3, rodando: true })
    som('inicio')
  }

  function pular() {
    const j = jogoRef.current
    if (!relogio.jogando() || !j.rodando || j.noAr) return
    j.abaixado = 0
    j.vy = IMPULSO
    j.noAr = true
    som('pulo')
  }

  /** Abaixar dura pouco e sozinho: segurar abaixado o jogo inteiro seria trapaça. */
  function abaixar() {
    const j = jogoRef.current
    if (!relogio.jogando() || !j.rodando) return
    if (j.noAr) {
      // no ar, abaixar puxa ele pro chão — é como se jogasse o peso pra baixo,
      // e serve pra corrigir um pulo dado cedo demais
      if (j.vy < 3.2) som('queda')
      j.vy = Math.max(j.vy, 3.2)
      return
    }
    if (!j.abaixado) som('abaixar')
    j.abaixado = 34
  }

  // ---------------------------------------------------------------- gestos
  //
  // O pedido do dono foi este: **arrastar na tela**. Arrasta pra cima, pula;
  // arrasta pra baixo, abaixa.
  //
  // O que existia antes era "metade de cima da tela pula, metade de baixo
  // abaixa". Parece a mesma coisa e não é: obriga a pessoa a mirar numa metade
  // invisível enquanto olha pro obstáculo. Errar a metade custava uma vida, e
  // no calor do jogo o polegar sempre volta pro mesmo lugar — na prática, quem
  // jogava só conseguia pular.
  //
  // O gesto resolve porque a DIREÇÃO é o comando: o dedo pode começar em
  // qualquer ponto da pista. Ele dispara no meio do arrasto (não na soltura),
  // senão o pulo sairia tarde demais pra servir de reflexo.
  const gesto = useRef(null)
  useLayoutEffect(() => {
    if (relogio.fase !== 'jogando') gesto.current = null
  }, [relogio.fase])

  function inicioGesto(e) {
    if (!relogio.jogando() || gesto.current || e.button !== 0) return
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    gesto.current = { id: e.pointerId, x: e.clientX, y: e.clientY, usado: false, t: performance.now() }
    try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* segue sem captura */ }
  }

  function moverGesto(e) {
    const g = gesto.current
    if (!g || g.id !== e.pointerId || g.usado) return
    const dx = e.clientX - g.x
    const dy = e.clientY - g.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < GESTO_MIN) return
    g.usado = true
    if (Math.abs(dx) > Math.abs(dy)) return
    if (dy < 0) pular()
    else abaixar()
  }

  function fimGesto(e) {
    const g = gesto.current
    if (!g || g.id !== e.pointerId) return
    // Um gesto curto pode chegar à soltura antes do próximo pointermove.
    moverGesto(e)
    gesto.current = null
    try { e.currentTarget.releasePointerCapture?.(e.pointerId) } catch { /* já solto */ }
    // Toque seco, sem arrastar, continua valendo como pular. Tirar isso
    // quebraria quem já pegou o jeito de tocar — e pular é o gesto mais usado.
    if (!g.usado && performance.now() - g.t < 350) pular()
  }

  function cancelarGesto(e) {
    if (gesto.current?.id === e.pointerId) gesto.current = null
  }

  function tecla(e) {
    if (!relogio.jogando() || !['ArrowUp', 'ArrowDown', ' '].includes(e.key)) return
    e.preventDefault()
    if (e.repeat) return
    if (e.key === 'ArrowDown') abaixar()
    else pular()
  }

  // ---------------------------------------------------------------- desenho
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !ativo) return
    let lite
    if (!view.ready) {
      const painter = new Painter(canvas)
      painter.resize(dim.w, dim.h)
      const scratch = document.createElement('canvas')
      const actor = new Painter(scratch)
      actor.resize(PET_L, PET_A)
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
      lite = () => desenhar(painter, actor, scratch, pet, jogoRef.current, relogio.tempo(), dim, motion.matches)
      lite()
    }

    let quadro = 0
    const sync = j => setPlacar({ pontos:j.pontos, vidas:j.vidas, rodando:true })
    const point = j => { sync(j); som('petisco') }
    const hit = j => { sync(j); som('impacto') }
    const tick = j => {
      const noAr = j.noAr
      tickRunner(j, dim.w, point, hit, terminar)
      if (noAr && !j.noAr && j.rodando) som('pouso')
    }
    const laco = () => {
      if (!relogio.jogando()) return
      const j = jogoRef.current
      const now = relogio.tempo()
      advanceRunner(j, now, tick)
      lite?.()
      if (j.rodando) quadro = requestAnimationFrame(laco)
    }
    if (relogio.jogando()) quadro = requestAnimationFrame(laco)
    return () => cancelAnimationFrame(quadro)
  }, [pet, dim.w, dim.h, dim.chao, ativo, relogio.fase, view.ready])

  function terminar(j) {
    som(j.pontos >= TETO_PONTOS ? 'vitoria' : 'fim')
    j.rodando = false
    const dur = relogio.encerrar()
    setPlacar({ pontos: j.pontos, vidas: Math.max(0, j.vidas), rodando: false })
    setFim({ pontos: j.pontos })
    // o piso de 5s é exigência do servidor: partida mais curta que isso não é partida
    aoTerminar?.(j.pontos, Math.max(5000, Math.min(180000, dur)), j.partidaId)
  }

  return (
    <>
      <div className={telaCheia ? 'runner-viewport-full' : undefined}>
        <div
          ref={quadroRef}
          role="region"
          aria-label="Pista de corrida"
          aria-describedby="controles-corrida"
          tabIndex={placar.rodando && !pausado ? 0 : -1}
          onKeyDown={tecla}
          className={`runner-frame ${telaCheia ? 'cheia' : ''}`}
          onPointerDown={inicioGesto}
          onPointerMove={moverGesto}
          onPointerUp={fimGesto}
          onPointerCancel={cancelarGesto}
          onLostPointerCapture={cancelarGesto}
        >
          <canvas ref={canvasRef} className="runner-canvas" style={{visibility:view.ready?'hidden':'visible'}} />
          {ativo && <canvas ref={view.canvas} aria-hidden="true" style={{...surfaceStyle,visibility:view.ready?'visible':'hidden'}} />}
          {/* O placar mora DENTRO da pista. Ele é posicionado de forma absoluta, e
              fora de um pai com `position: relative` ele se ancorava na PÁGINA —
              aparecia por cima do título da tela, não sobre o jogo. */}
          <div className="game-hud">
            <strong>{placar.pontos} petiscos</strong>
            <span role="img" aria-label={`${placar.vidas} de 3 vidas`}>
              {'●'.repeat(Math.max(0, placar.vidas))}
              {'○'.repeat(Math.max(0, 3 - placar.vidas))}
            </span>
          </div>
          {pausado && <div className="runner-overlay" role="status"><strong>Corrida pausada</strong></div>}
          {!placar.rodando && (
            <div className="runner-overlay">
              {fim ? (
                <>
                  <strong>{fim.pontos} petiscos</strong>
                  <span>
                    {fim.pontos >= TETO_PONTOS
                      ? 'Correu tudo que dava!'
                      : 'As três vidas acabaram.'}
                  </span>
                </>
              ) : (
                <strong>Pegue os petiscos</strong>
              )}
            </div>
          )}
        </div>
      </div>

      <p id="controles-corrida" className="muted tiny center">
        Toque ou arraste para cima para pular. Arraste para baixo para abaixar.
        No teclado, use ↑ ou Espaço para pular e ↓ para abaixar.
      </p>
      {placar.rodando ? (
        <button className="btn btn-primary btn-block" disabled={enviando}
          onClick={() => {
            if (pausado) {
              relogio.continuar()
              quadroRef.current.focus({ preventScroll: true })
            } else relogio.pausar()
          }}>
          {pausado ? 'Continuar corrida' : 'Pausar corrida'}
        </button>
      ) : (
        <button className="btn btn-primary btn-block" disabled={enviando} onClick={comecar}>
          {enviando ? 'Guardando...' : fim ? 'Correr de novo' : 'Começar a corrida'}
        </button>
      )}
    </>
  )
}

// ------------------------------------------------------------------ desenho
function desenhar(p, pintorPet, rascunho, pet, j, t, dim, reduced) {
  if (reduced) t = 0
  const { w: LARGURA, h: ALTURA, chao: CHAO } = dim
  p.clear('#bfe0ef')

  // morros ao fundo, andando devagar: é o que dá sensação de velocidade sem
  // precisar de nada complicado (paralaxe de duas camadas)
  const desloc = j ? (t / 26) % 160 : 0
  for (let i = -1; i < Math.ceil(LARGURA / 160) + 2; i++) {
    const x = i * 160 - (desloc % 160)
    p.fillPoly([[x, CHAO], [x + 44, CHAO - 34], [x + 90, CHAO]], '#8fbf85')
    p.fillPoly([[x + 70, CHAO], [x + 108, CHAO - 22], [x + 150, CHAO]], '#7fae7d')
  }

  // chão
  p.rect(0, CHAO, LARGURA, ALTURA - CHAO, '#c9a06b')
  p.rect(0, CHAO, LARGURA, 3, '#8a5f3c')
  const risco = j ? (t / 8) % 24 : 0
  for (let x = -24; x < LARGURA + 24; x += 24) p.rect(x - risco, CHAO + 9, 10, 2, '#a8763f')

  if (!j) return

  // obstáculos e petiscos
  for (const c of j.coisas) {
    if (c.pego) continue
    const x = Math.round(c.x)
    if (c.tipo === 'pedra') {
      p.solid(x - 7, CHAO - 14, 15, 14, '#8d8d97', '#33203a')
      p.rect(x - 4, CHAO - 11, 6, 4, '#a9a9b3')
    } else if (c.tipo === 'tronco') {
      // largo e baixo: exige pular na hora certa
      p.solid(x - 13, CHAO - 12, 27, 12, '#8a5f3c', '#33203a')
      p.rect(x - 10, CHAO - 9, 21, 2, '#6f4a2c')
      p.rect(x - 10, CHAO - 5, 21, 2, '#6f4a2c')
    } else if (c.tipo === 'galho') {
      // ALTO: pular não resolve, tem que abaixar
      p.rect(x - 2, CHAO - 62, 4, 26, '#6f4a2c')
      p.solid(x - 15, CHAO - 40, 31, 9, '#4f8a45', '#33203a')
      p.rect(x - 11, CHAO - 44, 8, 5, '#5f9c55')
      p.rect(x + 3, CHAO - 45, 9, 6, '#5f9c55')
    } else if (c.tipo === 'abelha') {
      // alta e balançando — também é de abaixar
      const y = Math.round(CHAO - 42 + Math.sin(t / 130 + x) * 3)
      p.solid(x - 6, y, 13, 9, '#f2c53d', '#33203a')
      p.rect(x - 3, y, 3, 9, '#3a3340')
      p.rect(x + 2, y, 3, 9, '#3a3340')
      const asa = Math.floor(t / 60) % 2
      p.rect(x - 5, y - 4 - asa, 6, 3, 'rgba(255,255,255,0.75)')
      p.rect(x + 1, y - 4 - asa, 6, 3, 'rgba(255,255,255,0.75)')
    } else if (c.tipo === 'ossinho') {
      // ponto lá no alto: só pega quem pula
      const y = CHAO - 46
      p.solid(x - 7, y, 14, 6, '#f0ebe2', '#33203a')
      p.solid(x - 10, y - 2, 5, 10, '#f0ebe2', '#33203a')
      p.solid(x + 6, y - 2, 5, 10, '#f0ebe2', '#33203a')
    } else {
      // petisco no chão
      p.solid(x - 7, CHAO - 24, 14, 6, '#f2c53d', '#33203a')
      p.rect(x - 9, CHAO - 26, 5, 10, '#f2c53d')
      p.rect(x + 5, CHAO - 26, 5, 10, '#f2c53d')
    }
  }

  // o bichinho
  const piscando = !reduced && j.piscando > 0 && Math.floor(j.piscando / 4) % 2 === 0
  if (!piscando) {
    const agachado = j.abaixado > 0 && !j.noAr
    pintorPet.clear()
    // A velocidade da corrida acelera o CICLO DE PASSO junto: com o clipe rodando
    // sempre no mesmo ritmo, o bichinho patinaria quando o jogo apertasse.
    drawPet(
      pintorPet,
      {
        ...pet,
        action: agachado ? 'deitar' : j.noAr ? 'pular' : j.rodando ? 'correr' : 'parado',
        velocidade: j.rodando ? Math.max(1, j.vel / VEL_INICIAL) : 1,
      },
      t,
      PET_ESCALA
    )
    // Agachar deixou de ser um ACHATAMENTO da imagem e virou pose de verdade.
    //
    // Antes o sprite era espremido pela metade no `drawImage` — o que, além de
    // deformar o bichinho, era mais uma redução em cima da redução que já
    // estragava a arte. Agora o clipe `deitar` abaixa o corpo dobrando as
    // pernas, que é o motivo de existir um esqueleto. A caixa de colisão não
    // muda: quem decide é `j.abaixado`, não a altura do desenho.
    const y = Math.round(CHAO - PET_A + 4 + j.y)
    p.ctx.drawImage(rascunho, Math.round(PET_X - PET_L / 2), y)
  }
}
