// Um AudioContext para o jogo, criado durante um gesto do usuário.
import { GRAVACOES, carregarPassos, carregarVoz, temGravacao, tocarGravacao, tocarPasso } from './petAudio.js'
import { vocalizar } from './petVoz.js'
import { liberarFoley, pararFoley, pararFoleyDaCena, pedirFoley } from './world/petFoley.js'
import { EFEITOS, aoMudarMudo, estaMudo, tocarEfeito, usarContexto } from './jogoAudio.js'

let ctx
let instalado = false
let saidaPets
let voz
let passosRecentes = []
let gestoComVoz = false
const ESPERA_GRAVACAO_MS = 120
const VALIDADE_GESTO_MS = 500

export function audioCtx() { return ctx }

// Desligar este nó também cala contatos de patas já agendados. Religando o
// som, os novos pedidos ganham uma saída limpa, sem a cauda do som anterior.
function silenciarPets() {
  pararFoley()
  encerrarVoz(voz)
  saidaPets?.disconnect()
  saidaPets = null
  passosRecentes = []
}

function canalPets() {
  if (!saidaPets) {
    saidaPets = ctx.createGain()
    saidaPets.connect(ctx.destination)
  }
  return saidaPets
}

function encerrarVoz(pedido, suavizar = false) {
  if (!pedido) return
  clearTimeout(pedido.timer)
  if (suavizar && pedido.canal) {
    // O onended da própria fonte desconecta o nó depois da troca de animal.
    pedido.canal.gain.setValueAtTime(1, ctx.currentTime)
    pedido.canal.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.012)
  } else {
    pedido.canal?.disconnect()
  }
  if (voz === pedido) voz = null
}

function tentarVoz(pedido, usarReserva) {
  if (pedido !== voz || pedido.canal) return
  if (document.hidden || estaMudo() || performance.now() - pedido.inicio > VALIDADE_GESTO_MS) {
    encerrarVoz(pedido)
    return
  }
  if (ctx.state !== 'running') return
  if (!usarReserva && !temGravacao(pedido.especie)) return
  const destino = ctx.createGain()
  destino.connect(canalPets())
  const opcoes = { humor: pedido.humor, volume: pedido.volume, destino, aoTerminar: () => encerrarVoz(pedido) }
  if (!tocarGravacao(ctx, pedido.especie, opcoes)) {
    if (!usarReserva) {
      destino.disconnect()
      return
    }
    vocalizar(ctx, pedido.especie, { ...opcoes, volume: pedido.volume * 0.55 })
  }
  pedido.canal = destino
  clearTimeout(pedido.timer)
}

function pedirVoz(detail, volume) {
  const [especie, humor = 'normal'] = String(detail).split(':')
  if (!Array.isArray(GRAVACOES[especie])) return
  gestoComVoz = true
  const inicio = performance.now()
  if (voz?.especie === especie) {
    if (voz.canal || inicio - voz.inicio <= VALIDADE_GESTO_MS) return
  }
  encerrarVoz(voz, true)
  const pedido = { especie, humor, volume, inicio }
  voz = pedido
  tentarVoz(pedido, false)
  const carga = carregarVoz(ctx, especie)
  if (!pedido.canal) {
    pedido.timer = setTimeout(() => tentarVoz(pedido, true), ESPERA_GRAVACAO_MS)
    carga.then(() => tentarVoz(pedido, true))
  }
}

function pedirPasso(especie, volume) {
  // Moradores podem chegar à borda no mesmo quadro. No máximo duas passadas
  // distintas por ataque, sem empilhar seis impactos no mesmo alto-falante.
  const agora = ctx.currentTime
  passosRecentes = passosRecentes.filter(passo => agora - passo.quando < 0.09)
  if (passosRecentes.length >= 2 || passosRecentes.some(passo => passo.especie === especie)) return
  passosRecentes.push({ especie, quando: agora })
  tocarPasso(ctx, especie, { volume, destino: canalPets(), reserva: true })
  carregarPassos(ctx)
}

function tone(freq,duration=.09,type='sine',gain=.035,delay=0){
  if(!ctx)return
  const o=ctx.createOscillator(),g=ctx.createGain(),now=ctx.currentTime+delay
  o.type=type;o.frequency.setValueAtTime(freq,now)
  g.gain.setValueAtTime(.0001,now);g.gain.exponentialRampToValueAtTime(gain,now+.012);g.gain.exponentialRampToValueAtTime(.0001,now+duration)
  o.connect(g).connect(ctx.destination);o.start(now);o.stop(now+duration+.02)
}
// 'pet' recebe espécie[:humor], 'pet-step' recebe espécie e 'step' é do avatar.
// Nos três casos o volume opcional (0..1) é relativo à mixagem da espécie.
export function playSound(kind, detail = '', { volume = 1, scope } = {}) {
  if (kind === 'pet-foley-stop') { if (detail) pararFoleyDaCena(detail); else pararFoley(); return }
  if (kind === 'pet-foley') {
    const nivel = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1
    if (pedirFoley(ctx, detail, nivel * (voz ? 0.64 : 1), canalPets, scope)) gestoComVoz = true
    return
  }
  if (!ctx || estaMudo()) return
  if (kind === 'pet' || kind === 'pet-step' || kind === 'step') {
    if (document.hidden) return
    const nivel = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1
    if (!nivel) return
    if (kind === 'pet') pedirVoz(detail, nivel)
    else if (ctx.state === 'running') pedirPasso(kind === 'step' ? 'humano' : detail, nivel)
    return
  }
  if (ctx.state !== 'running') return
  // Som de jogo e GRAVADO e mora em `jogoAudio.js`. Quando o arquivo ainda nao
  // baixou, `tocarEfeito` devolve false e o bipe abaixo assume na mesma hora —
  // ninguem espera a rede pra ouvir o proprio tiro.
  if(kind in EFEITOS){
    if(tocarEfeito(kind))return
    // A reserva conta a mesma historia com oscilador: acerto e afundamento
    // descem (impacto), agua e um sopro curto, e os dois jingles seguem o
    // contorno medido — vitoria sobe, derrota desce.
    if(kind==='naval-acerto'){tone(180,.18,'sawtooth',.05);tone(90,.3,'sawtooth',.04,.03);return}
    if(kind==='naval-afunda'){tone(120,.45,'sawtooth',.055);tone(60,.6,'sine',.05,.05);return}
    if(kind==='naval-agua'){tone(620,.07,'sine',.02);tone(420,.12,'sine',.015,.05);return}
    if(kind==='naval-vitoria'){tone(523,.14,'triangle',.04);tone(659,.14,'triangle',.04,.12);tone(784,.3,'triangle',.04,.24);return}
    if(kind==='naval-derrota'){tone(392,.18,'triangle',.035);tone(311,.18,'triangle',.035,.16);tone(233,.4,'triangle',.03,.32);return}
    // A cozinha, na mesma logica: o gesto vira um bipe que conta a mesma coisa.
    if(kind==='cozinha-picar'){tone(1200,.035,'square',.02);tone(900,.045,'square',.016,.03);return}
    if(kind==='cozinha-panela'){tone(300,.12,'sine',.03);tone(450,.1,'sine',.02,.06);return}
    if(kind==='cozinha-prato'){tone(1500,.05,'sine',.02);return}
    if(kind==='cozinha-lavar'){tone(700,.1,'sine',.015);tone(520,.14,'sine',.012,.06);return}
    if(kind==='cozinha-entregue'){tone(659,.1,'triangle',.04);tone(880,.2,'triangle',.04,.09);return}
    if(kind==='cozinha-errado'){tone(311,.14,'square',.03);tone(233,.22,'square',.028,.12);return}
    if(kind==='cozinha-queimou'){tone(260,.2,'sawtooth',.04);tone(180,.3,'sawtooth',.035,.16);return}
    if(kind==='cozinha-fim'){tone(523,.14,'triangle',.04);tone(659,.14,'triangle',.04,.13);tone(784,.14,'triangle',.04,.26);tone(1047,.34,'triangle',.04,.39);return}
    return
  }
  if(kind==='coin'){tone(740,.08,'square',.025);tone(990,.12,'square',.02,.07);return}
  if(kind==='success'){tone(440,.1,'triangle');tone(660,.1,'triangle',.035,.08);tone(880,.16,'triangle',.03,.16);return}
  if(kind==='game'){tone(240,.06,'square',.025);tone(360,.08,'square',.018,.04);return}
  tone(kind==='nav'?330:460,.055,'triangle',.018)
}
export function installSounds() {
  if (instalado) return
  instalado = true
  let preparado = false
  const unlock = (evento) => {
    if (!evento.isTrusted) return
    if (evento.type === 'pointerdown' || evento.type === 'keydown') gestoComVoz = false
    const Audio = window.AudioContext || window.webkitAudioContext
    if (!document.hidden && !estaMudo()) liberarFoley()
    if (!ctx) {
      if (!Audio) return
      ctx = new Audio()
      usarContexto(ctx)
      ctx.addEventListener('statechange', () => {
        if (ctx.state !== 'running') pararFoley()
        if (ctx.state === 'running' && voz) {
          tentarVoz(voz, performance.now() - voz.inicio >= ESPERA_GRAVACAO_MS)
        } else if (ctx.state !== 'running' && (voz?.canal || saidaPets)) {
          silenciarPets()
        }
      })
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {})
    if (!preparado && !estaMudo()) {
      preparado = true
      for (const especie of Object.keys(GRAVACOES)) carregarVoz(ctx, especie)
      carregarPassos(ctx)
    }
  }
  // Captura precede o onPointerDown do React. No toque móvel o navegador
  // também pode conceder ativação só ao soltar. O teclado tem seu próprio gesto.
  for (const tipo of ['pointerdown', 'pointerup', 'keydown', 'click']) {
    window.addEventListener(tipo, unlock, { capture: true, passive: true })
  }
  aoMudarMudo(mudo => { if (mudo) silenciarPets() })
  window.addEventListener('storage', () => { if (estaMudo()) silenciarPets() })
  document.addEventListener('visibilitychange', () => { if (document.hidden) silenciarPets() })
  window.addEventListener('pagehide', silenciarPets)
  document.addEventListener('freeze', silenciarPets)
  window.addEventListener('popstate', pararFoley)
  window.navigation?.addEventListener('navigate', pararFoley)
  document.addEventListener('click', (e) => {
    const respondeu = gestoComVoz
    gestoComVoz = false
    const el = e.target.closest?.('button,a')
    // O caminho do evento conserva a cena mesmo quando a ação desmonta o botão.
    if (!el || respondeu || e.composedPath().some(node =>
      node.hasAttribute?.('data-album-audio') || node.hasAttribute?.('data-game-audio'))) return
    const text = (el.textContent || '').toLowerCase()
    playSound(text.includes('comprar') || text.includes('coração') ? 'coin' : el.tagName === 'A' ? 'nav' : 'tap')
  })
  window.casalSound = playSound
}
