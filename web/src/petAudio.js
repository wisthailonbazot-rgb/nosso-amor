// Gravações e atribuições em public/sons/CREDITOS.md. O jogo usa síntese
// enquanto a gravação estiver indisponível.
/**
 * Cada espécie tem gravações próprias. Mais de uma variação impede que todo
 * carinho pareça apertar exatamente o mesmo botão de brinquedo.
 */
export const GRAVACOES = {
  gato: ['/sons/gato-miado.ogg'],
  cachorro: [
    '/sons/bichos/cachorro-1.ogg',
    '/sons/bichos/cachorro-2.ogg',
    '/sons/bichos/cachorro-3.ogg',
  ],
  coelho: ['/sons/bichos/coelho-1.ogg', '/sons/bichos/coelho-2.ogg'],
  passaro: ['/sons/bichos/passaro-1.ogg', '/sons/bichos/passaro-2.ogg'],
  capivara: ['/sons/bichos/capivara-1.ogg', '/sons/bichos/capivara-2.ogg'],
  // Dragão não existe para ser gravado: o silvo de jacaré dá uma voz animal
  // real, grave e reptiliana, sem voltar ao oscilador artificial.
  dragao: ['/sons/bichos/dragao-1.ogg', '/sons/bichos/dragao-2.ogg'],
}

export const PASSOS = [1, 2, 3, 4].map((n) => `/sons/bichos/passo-${n}.ogg`)

const tomadas = new Set([...Object.values(GRAVACOES).flat(), ...PASSOS])
const oggIncompativel = new Set()
let aceitaVorbis

function prefereMp3(caminho) {
  if (!tomadas.has(caminho)) return false
  if (aceitaVorbis === undefined) {
    const audio = globalThis.document?.createElement?.('audio')
    aceitaVorbis = audio?.canPlayType?.('audio/ogg; codecs="vorbis"') !== ''
  }
  return !aceitaVorbis || oggIncompativel.has(caminho)
}

async function baixarBytes(url) {
  const resposta = await fetch(url, { cache: 'force-cache' })
  if (!resposta.ok) throw new Error(String(resposta.status))
  return resposta.arrayBuffer()
}

function decodificar(ctx, bytes) {
  // Safari antigo usa callbacks. Também trate a Promise dos motores modernos.
  return new Promise((resolve, reject) => {
    ctx.decodeAudioData(bytes, resolve, reject)?.catch?.(reject)
  })
}

async function carregarTomada(ctx, caminho) {
  const mp3 = caminho.replace(/\.ogg$/, '.mp3')
  if (prefereMp3(caminho)) return decodificar(ctx, await baixarBytes(mp3))
  // Uma falha de HTTP ou na leitura do corpo segue direto para a reserva.
  const bytes = await baixarBytes(caminho)
  try {
    return await decodificar(ctx, bytes)
  } catch (erro) {
    // WebKit antigo pode indicar formato inválido pelo callback sem motivo.
    const falhaDeFormato = erro == null || erro.name === 'EncodingError' || erro.name === 'NotSupportedError'
    if (!falhaDeFormato || !tomadas.has(caminho) || ctx.state === 'closed' || ctx.state === 'interrupted') throw erro
    oggIncompativel.add(caminho)
    return decodificar(ctx, await baixarBytes(mp3))
  }
}

// Uma falha de rede pode passar quando o aparelho volta à rede. O intervalo
// também evita repetir um download falho a cada passo do animal.
const prontos = new Map()
const emCarga = new Map()
const tentarDepois = new Map()
const rodizios = new Map()

export function carregarAudioPet(ctx, caminho, { tentarAgora = false } = {}) {
  if (prontos.has(caminho)) return prontos.get(caminho)
  if (emCarga.has(caminho)) return emCarga.get(caminho)
  if (!tentarAgora && performance.now() < (tentarDepois.get(caminho) || 0)) return null
  const pedido = carregarTomada(ctx, caminho)
    .then(buffer => {
      prontos.set(caminho, buffer)
      tentarDepois.delete(caminho)
      return buffer
    })
    .catch(() => {
      tentarDepois.set(caminho, performance.now() + 30000)
      return null
    })
    .finally(() => emCarga.delete(caminho))
  emCarga.set(caminho, pedido)
  return pedido
}

export async function carregarVoz(ctx, especie) {
  if (!ctx || !Array.isArray(GRAVACOES[especie])) return null
  const audios = (await Promise.all(GRAVACOES[especie].map(path => carregarAudioPet(ctx, path)))).filter(Boolean)
  return audios.length ? audios : null
}

export async function carregarPassos(ctx) {
  if (!ctx) return []
  return (await Promise.all(PASSOS.map(path => carregarAudioPet(ctx, path)))).filter(Boolean)
}

export function temGravacao(especie) {
  return Array.isArray(GRAVACOES[especie]) && GRAVACOES[especie].some(path => prontos.has(path))
}

// Sorteia todos os recortes disponíveis antes de repetir. O último de uma
// rodada também não pode ser o primeiro da rodada seguinte.
function escolher(caminhos, chave) {
  const disponiveis = caminhos.filter(path => prontos.has(path))
  if (!disponiveis.length) return null
  let rodada = rodizios.get(chave)
  if (!rodada?.restantes.length || rodada.total !== disponiveis.length) {
    rodada = { restantes: disponiveis, total: disponiveis.length, ultimo: rodada?.ultimo }
    rodizios.set(chave, rodada)
  }
  let opcoes = rodada.restantes
  if (opcoes.length > 1) opcoes = opcoes.filter(path => path !== rodada.ultimo)
  const caminho = opcoes[Math.floor(Math.random() * opcoes.length)]
  rodada.restantes.splice(rodada.restantes.indexOf(caminho), 1)
  rodada.ultimo = caminho
  return caminho
}

// Margem antes do primeiro ataque, medida nos recortes (segundos). O miado
// aprovado começa no primeiro sample e mantém o ganho e o humor originais.
const ENTRADA = {
  cachorro: [0.06, 0.07, 0.10], coelho: [0.12, 0.08],
  capivara: [0.47, 0.29], passaro: [0.11, 0.04],
}
const NIVEL_VOZ = { gato: 0.85, cachorro: 0.62, coelho: 0.54, passaro: 0.55, capivara: 0.62, dragao: 0.61 }

export function tocarGravacao(ctx, especie, { humor = 'normal', volume = 1, destino, aoTerminar } = {}) {
  if (!ctx || !temGravacao(especie)) return false
  const caminhos = GRAVACOES[especie]
  const caminho = escolher(caminhos, especie)
  const audio = prontos.get(caminho)
  const inicio = ENTRADA[especie]?.[caminhos.indexOf(caminho)] || 0
  const ritmo = humor === 'doente' ? 0.78 : humor === 'triste' ? 0.86 : humor === 'feliz' ? 1.08 : 1
  const expressao = humor === 'doente' ? 0.5 / 0.85 : humor === 'triste' ? 0.68 / 0.85 : 1
  const nivel = NIVEL_VOZ[especie] * expressao * volume
  const fonte = ctx.createBufferSource()
  fonte.buffer = audio
  fonte.playbackRate.value = ritmo * (0.975 + Math.random() * 0.05)
  const agora = ctx.currentTime
  const fim = agora + (audio.duration - inicio) / fonte.playbackRate.value
  const ganho = ctx.createGain()
  ganho.gain.setValueAtTime(inicio ? 0 : nivel, agora)
  ganho.gain.linearRampToValueAtTime(nivel, agora + 0.004)
  ganho.gain.setValueAtTime(nivel, Math.max(agora + 0.004, fim - 0.06))
  ganho.gain.linearRampToValueAtTime(0, fim)
  fonte.connect(ganho).connect(destino || ctx.destination)
  if (aoTerminar) fonte.onended = aoTerminar
  fonte.start(agora, inicio)
  return true
}

// Cada pedido vem de uma célula percorrida. O segundo contato pertence à
// mesma passada (aterrissagem do salto ou segunda pata), sem relógio de marcha.
const PASSADA = {
  gato:     { ritmo: 1.17, nivel: 0.11, hz: 280 },
  cachorro: { ritmo: 1.04, nivel: 0.15, hz: 215, segundo: 0.16, acento: 0.62 },
  coelho:   { ritmo: 1.34, nivel: 0.12, hz: 325, segundo: 0.085, acento: 0.82 },
  passaro:  { ritmo: 1.62, nivel: 0.085, hz: 440, segundo: 0.062, acento: 0.55 },
  capivara: { ritmo: 0.86, nivel: 0.20, hz: 155 },
  dragao:   { ritmo: 0.72, nivel: 0.24, hz: 115 },
  humano:   { ritmo: 1.00, nivel: 0.18, hz: 195 },
}
// Compensa parte dos 6,7 dB de diferença de pico entre os quatro impactos.
const GANHO_RECORTE = [0.82, 0.98, 1.12, 1.55]

export function tocarPasso(ctx, especie, { volume = 1, destino, reserva = false } = {}) {
  if (!ctx) return false
  const perfil = PASSADA[especie] || PASSADA.humano
  const gravado = PASSOS.some(path => prontos.has(path))
  if (!gravado && !reserva) return false
  const agora = ctx.currentTime
  function contato(atraso, acento) {
    const quando = agora + atraso
    const ganho = ctx.createGain()
    const nivel = perfil.nivel * volume * acento
    ganho.connect(destino || ctx.destination)
    if (gravado) {
      const caminho = escolher(PASSOS, 'passos')
      const fonte = ctx.createBufferSource()
      fonte.buffer = prontos.get(caminho)
      fonte.playbackRate.value = perfil.ritmo * (0.97 + Math.random() * 0.06)
      ganho.gain.value = nivel * GANHO_RECORTE[PASSOS.indexOf(caminho)]
      fonte.connect(ganho)
      fonte.start(quando)
    } else {
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(perfil.hz, quando)
      osc.frequency.exponentialRampToValueAtTime(perfil.hz * 0.55, quando + 0.045)
      ganho.gain.setValueAtTime(0, quando)
      ganho.gain.linearRampToValueAtTime(nivel * 0.18, quando + 0.004)
      ganho.gain.linearRampToValueAtTime(0, quando + 0.045)
      osc.connect(ganho)
      osc.start(quando)
      osc.stop(quando + 0.046)
    }
  }
  contato(0, 1)
  if (perfil.segundo) contato(perfil.segundo, perfil.acento)
  return true
}
