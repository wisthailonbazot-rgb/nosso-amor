import { criarTimbre, TIMBRES } from './timbresJogo.js'

/**
 * O AudioContext — ENTREGUE por `sound.js`, nunca importado dele.
 *
 * A direção importa. `sound.js` já importa este módulo (é ele quem recebe o
 * pedido `playSound('naval-acerto')` e reparte), e importar de volta fecharia um
 * ciclo. Ciclo de módulo não estoura na hora: ele funciona até o dia em que o
 * empacotador muda a ordem de avaliação e um dos dois lados nasce `undefined` —
 * e aí o som some sem erro nenhum na tela, que é o tipo de defeito que este
 * projeto já perseguiu por dias.
 *
 * Com a entrega, a seta aponta pra um lado só: `sound.js` → `jogoAudio.js`.
 *
 * O contexto é UM só no app inteiro. Um segundo, criado aqui, funcionaria no
 * Chrome e ficaria mudo no iPhone: o desbloqueio do Safari vale pro contexto que
 * existia no momento do toque.
 */
let ctx = null
const audioCtx = () => ctx

/**
 * Quem pediu carga ANTES de existir contexto.
 *
 * Isto conserta um defeito que foi medido no navegador: a tela pede
 * `prepararEfeitos` ao montar, mas o `AudioContext` só nasce no primeiro toque
 * de verdade. Quando a tela monta antes desse toque, `carregar` não tinha nada
 * onde decodificar, devolvia `null` **e ia embora** — nenhum arquivo era pedido,
 * nada reclamava, e o pacote de sons simplesmente não existia naquela sessão.
 *
 * Falha calada e permanente: o jogo continuava funcionando com os bipes de
 * reserva, então de fora parecia certo. É o mesmo formato de defeito da tela de
 * fim que não aparecia — a rede de segurança escondendo o estrago.
 *
 * Agora o pedido fica guardado e é atendido no instante em que o contexto chega.
 */
const naFila = new Set()

export function usarContexto(novo) {
  if (ctx === novo) return
  ctx?.removeEventListener('statechange', aoSuspender)
  pararEfeitos()
  saidaJogos?.disconnect()
  saidaJogos = null
  ctx = novo
  if (!ctx) return
  ctx.addEventListener('statechange', aoSuspender)
  const pendentes = [...naFila]
  naFila.clear()
  for (const caminho of pendentes) carregar(caminho)
  // A música tem o mesmo problema, e é mais visível: a partida começaria em
  // silêncio pra sempre porque o pedido chegou um instante cedo demais.
  if (musicaAtual) tocarMusica(musicaAtual)
}

/** Os efeitos, por nome. O nome é o que a tela pede; o caminho é detalhe daqui. */
export const EFEITOS = {
  // null indica um timbre gerado localmente, sem download.
  ...Object.fromEntries(Object.keys(TIMBRES).map(nome => [nome, null])),
  'bolinha-pegar': '/sons/foley/bola-1.mp3',
  'corrida-pouso': '/sons/bichos/passo-1.mp3',
  'naval-acerto': '/sons/naval/acerto.ogg',
  'naval-afunda': '/sons/naval/afunda.ogg',
  'naval-agua': '/sons/naval/agua.ogg',
  'naval-vitoria': '/sons/naval/vitoria.ogg',
  'naval-derrota': '/sons/naval/derrota.ogg',

  // A cozinha. Os nomes dizem o GESTO, e nao o arquivo: trocar o som e trocar o
  // arquivo, e nenhuma tela precisa saber.
  'cozinha-picar': '/sons/cozinha/picar.ogg',
  'cozinha-panela': '/sons/cozinha/panela.ogg',
  'cozinha-pegar': '/sons/cozinha/pegar.ogg',
  'cozinha-prato': '/sons/cozinha/prato.ogg',
  'cozinha-lavar': '/sons/cozinha/lavar.ogg',
  'cozinha-entregue': '/sons/cozinha/entregue.ogg',
  'cozinha-errado': '/sons/cozinha/errado.ogg',
  'cozinha-queimou': '/sons/cozinha/queimou.ogg',
  'cozinha-fim': '/sons/cozinha/fim.ogg',
}

/** As músicas de fundo, por nome. */
export const MUSICAS = {
  naval: '/sons/naval/tema.ogg',
  cozinha: '/sons/cozinha-tema.ogg',
}

const caminhosEfeitos = new Set(Object.values(EFEITOS).filter(Boolean))
const mixagem = new WeakMap()

// O MP3 da bolinha é bem mais baixo que as panelas. Meça o pico de todos
// os canais uma vez e conserve 2 ms antes do ataque para evitar estalos.
function medirAmostra(buffer) {
  let pico = 0
  for (let i = 0; i < buffer.numberOfChannels; i++) {
    for (const valor of buffer.getChannelData(i)) pico = Math.max(pico, Math.abs(valor))
  }
  let inicio = buffer.length
  for (let i = 0; i < buffer.numberOfChannels; i++) {
    const canal = buffer.getChannelData(i)
    for (let j = 0; j < inicio; j++) {
      if (Math.abs(canal[j]) > pico * 0.012) { inicio = j; break }
    }
  }
  return { escala: Math.min(4, 0.72 / (pico || 1)), inicio: pico ? Math.max(0, inicio / buffer.sampleRate - 0.002) : 0 }
}

const prontos = new Map()   // nome -> AudioBuffer já decodificado
const desistidos = new Set() // quem já falhou não é tentado a cada tiro
const baixando = new Map()  // nome -> Promise, pra dois pedidos não virarem dois downloads

const CHAVE_MUDO = 'casal:som-mudo'
let mudoNaSessao = false
let somenteNaMemoria = false
const ouvintesMudo = new Set()

export function aoMudarMudo(ouvinte) {
  ouvintesMudo.add(ouvinte)
  return () => ouvintesMudo.delete(ouvinte)
}

/**
 * Está no mudo?
 *
 * Vive no `localStorage` porque é preferência do aparelho, não do casal: o
 * celular dela pode estar no silencioso numa reunião enquanto o dele não está.
 * O `try` existe porque em aba privada o acesso ESTOURA em vez de devolver
 * vazio — e um jogo que não abre por causa disso seria um estrago grande por um
 * motivo pequeno.
 */
export function estaMudo() {
  if (somenteNaMemoria) return mudoNaSessao
  try { return localStorage.getItem(CHAVE_MUDO) === '1' } catch { return mudoNaSessao }
}

export function definirMudo(mudo) {
  mudoNaSessao = !!mudo
  try {
    localStorage.setItem(CHAVE_MUDO, mudo ? '1' : '0')
    somenteNaMemoria = false
  } catch { somenteNaMemoria = true }
  for (const ouvinte of ouvintesMudo) ouvinte(mudoNaSessao)
  if (mudo) pararMusica()
  else if (musicaAtual) tocarMusica(musicaAtual)
}

/**
 * Baixa e decodifica um arquivo, uma vez só.
 *
 * Devolve `null` sempre que não der — arquivo inexistente, rede caída, formato
 * que o navegador não decodifica. Quem chama trata `null` como "usa o bipe", e é
 * isso que impede o jogo de ficar mudo por causa de um download.
 */
async function carregar(caminho) {
  const ctx = audioCtx()
  if (desistidos.has(caminho)) return null
  // Sem contexto ainda: guarda o pedido em vez de descartá-lo. Ver `naFila`.
  if (!ctx) { naFila.add(caminho); return null }
  if (prontos.has(caminho)) return prontos.get(caminho)
  if (baixando.has(caminho)) return baixando.get(caminho)

  const tarefa = (async () => {
    try {
      const resposta = await fetch(caminho, { cache: 'force-cache' })
      if (!resposta.ok) throw new Error(String(resposta.status))
      const buffer = await ctx.decodeAudioData(await resposta.arrayBuffer())
      if (caminhosEfeitos.has(caminho)) mixagem.set(buffer, medirAmostra(buffer))
      prontos.set(caminho, buffer)
      return buffer
    } catch {
      desistidos.add(caminho)
      return null
    } finally {
      baixando.delete(caminho)
    }
  })()
  baixando.set(caminho, tarefa)
  return tarefa
}

// Cada voz pertence ao jogo que a criou, inclusive as agendadas para a
// chegada do cozinheiro. A pausa nunca suspende o contexto compartilhado.
const vozes = new Map()
const sintetizados = new Map()
const MAX_VOZES = 8

export function pararEfeitos(jogo) {
  for (const [fonte, voz] of vozes) {
    if (jogo && jogo !== voz.jogo) continue
    voz.limpar()
    fonte.stop()
  }
}

const CHAVE_GANHO = 'casal:ganho-jogos'
let ganhoJogos = 0.55
let saidaJogos = null
try {
  const salvo = localStorage.getItem(CHAVE_GANHO)
  if (salvo !== null && Number.isFinite(Number(salvo))) ganhoJogos = Math.min(1, Math.max(0, Number(salvo)))
} catch { /* preferência apenas nesta sessão */ }

export const lerGanhoJogos = () => ganhoJogos

export function definirGanhoJogos(valor) {
  if (!Number.isFinite(valor)) return
  ganhoJogos = Math.min(1, Math.max(0, valor))
  if (saidaJogos) saidaJogos.gain.setTargetAtTime(ganhoJogos, ctx.currentTime, 0.008)
  try { localStorage.setItem(CHAVE_GANHO, String(ganhoJogos)) } catch { /* sessão privada */ }
}

function canalJogos() {
  if (!saidaJogos) {
    saidaJogos = ctx.createGain()
    saidaJogos.gain.value = ganhoJogos
    saidaJogos.connect(ctx.destination)
  }
  return saidaJogos
}

function aoSuspender() {
  if (ctx?.state !== 'running') pararEfeitos()
}
let paginaPausada = false
function suspenderPagina() {
  paginaPausada = true
  pararEfeitos()
}
function retomarPagina() { paginaPausada = false }

export function somJogoDisponivel() {
  return !paginaPausada && !globalThis.document?.hidden && !estaMudo()
}

aoMudarMudo(mudo => { if (mudo) pararEfeitos() })
if (typeof window !== 'undefined') {
  window.addEventListener('storage', () => { if (estaMudo()) pararEfeitos() })
  window.addEventListener('pagehide', suspenderPagina)
  window.addEventListener('pageshow', retomarPagina)
  document.addEventListener('freeze', suspenderPagina)
  document.addEventListener('resume', retomarPagina)
  document.addEventListener('visibilitychange', () => { if (document.hidden) pararEfeitos() })
}

/** Nunca espera a rede nem reproduz depois do gesto por causa de um download. */
export function tocarEfeito(nome, { volume = 0.5, atraso = 0 } = {}) {
  const ctx = audioCtx()
  if (!Object.hasOwn(TIMBRES, nome) || !ctx || ctx.state !== 'running' ||
      !somJogoDisponivel() || !Number.isFinite(volume) || volume <= 0) return false
  const caminho = EFEITOS[nome]
  let buffer = prontos.get(caminho)
  if (!buffer) {
    if (caminho) carregar(caminho)
    buffer = sintetizados.get(nome)
    if (!buffer) {
      buffer = criarTimbre(ctx, TIMBRES[nome])
      sintetizados.set(nome, buffer)
    }
  }

  if (vozes.size >= MAX_VOZES) {
    const [antiga, voz] = vozes.entries().next().value
    voz.limpar()
    antiga.stop()
  }
  const fonte = ctx.createBufferSource()
  const ganho = ctx.createGain()
  fonte.buffer = buffer
  const amostra = mixagem.get(buffer)
  ganho.gain.value = Math.min(1, volume) * (amostra?.escala ?? 1)
  fonte.connect(ganho).connect(canalJogos())
  const limpar = () => {
    vozes.delete(fonte)
    fonte.disconnect()
    ganho.disconnect()
    if (!vozes.size) {
      saidaJogos?.disconnect()
      saidaJogos = null
    }
    fonte.onended = null
  }
  vozes.set(fonte, { jogo: nome.split('-')[0], limpar })
  fonte.onended = limpar
  const espera = Number.isFinite(atraso) ? Math.max(0, atraso) : 0
  fonte.start(ctx.currentTime + espera, amostra?.inicio ?? 0)
  return true
}

export function prepararEfeitos(prefixo) {
  for (const [nome, caminho] of Object.entries(EFEITOS)) {
    if (caminho && nome.startsWith(prefixo)) carregar(caminho)
  }
}

// ------------------------------------------------------------------- a música
//
// Um nó só, guardado aqui no módulo. Trocar de tela não pode empilhar duas
// músicas tocando juntas, e é exatamente isso que acontece se cada tela guardar
// a sua: o React desmonta a tela velha DEPOIS de montar a nova em algumas
// transições, e as duas ficariam vivas ao mesmo tempo.
let fonteMusica = null
let ganhoMusica = null
let musicaAtual = null
const VOLUME_MUSICA = 0.22

/**
 * Começa (ou troca) a música de fundo, em laço.
 *
 * **Só funciona depois de um toque**, e isso não é um azar a contornar: o
 * `AudioContext` só nasce no primeiro `pointerdown` (regra do Safari/iOS, ver
 * `sound.js`). Como quem chama isto é o botão de começar a partida, o toque já
 * aconteceu. Se por algum caminho não tiver acontecido, a música simplesmente
 * não começa — e nunca um erro na tela.
 *
 * Entra em rampa de 1,2 s. Música que começa no volume cheio assusta, ainda mais
 * num app que a pessoa abre na cama.
 */
export function tocarMusica(nome) {
  musicaAtual = nome
  const caminho = MUSICAS[nome]
  const ctx = audioCtx()
  if (!caminho || !ctx || ctx.state !== 'running' || estaMudo()) return
  carregar(caminho).then((buffer) => {
    // Duas guardas, e as duas já aconteceram de verdade em telas com abas: o
    // pedido pode voltar depois de a pessoa ter saído do jogo (`musicaAtual`
    // mudou), ou depois de outra chamada já ter posto música pra tocar.
    if (!buffer || musicaAtual !== nome || fonteMusica) return
    const fonte = ctx.createBufferSource()
    const ganho = ctx.createGain()
    fonte.buffer = buffer
    fonte.loop = true
    ganho.gain.setValueAtTime(0.0001, ctx.currentTime)
    ganho.gain.exponentialRampToValueAtTime(VOLUME_MUSICA, ctx.currentTime + 1.2)
    fonte.connect(ganho).connect(ctx.destination)
    fonte.start()
    fonteMusica = fonte
    ganhoMusica = ganho
  })
}

/** Para a música, descendo o volume — cortar seco estala no alto-falante. */
export function pararMusica() {
  musicaAtual = null
  const ctx = audioCtx()
  const fonte = fonteMusica
  const ganho = ganhoMusica
  fonteMusica = null
  ganhoMusica = null
  if (!fonte || !ctx) return
  try {
    ganho.gain.cancelScheduledValues(ctx.currentTime)
    ganho.gain.setValueAtTime(Math.max(0.0001, ganho.gain.value), ctx.currentTime)
    ganho.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35)
    fonte.stop(ctx.currentTime + 0.4)
  } catch {
    // `stop` estoura se a fonte nem chegou a começar. Não há o que fazer, e
    // também não há nada tocando — é justamente o caso que queríamos.
  }
}
