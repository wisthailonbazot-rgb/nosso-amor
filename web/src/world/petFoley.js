import { carregarAudioPet, GRAVACOES } from '../petAudio.js'
import { estaMudo } from '../jogoAudio.js'

// Um ataque por mudança de comportamento. Os próprios recortes contêm
// as respirações, mordidas e batidas sucessivas, no ritmo da gravação.
const intervaloMs = {
  ronrom: 3900, escova: 1400, roer: 2100, folhas: 2400,
  agua: 2300, deitar: 4800, asas: 1450, bola: 700,
}
function familia(species, action) {
  if (!Array.isArray(GRAVACOES[species])) return null
  switch (action) {
    case 'carinho': return species === 'gato' ? 'ronrom' : 'escova'
    case 'escovar': return 'escova'
    case 'arranhar': return 'escova'
    case 'treinar': return 'bola'
    case 'roer': return species === 'coelho' ? 'roer' : null
    case 'forragear': return 'folhas'
    case 'agua': return 'agua'
    case 'deitar': return 'deitar'
    case 'asas': return species === 'passaro' || species === 'dragao' ? 'asas' : null
    case 'bola': return 'bola'
    default: return null
  }
}

let liberado = false
const midias = new Map()
let atual
let proximoAtaque = 0
const ultimos = new Map()
const ultimaTomada = new Map()

export function liberarFoley() {
  liberado = true
}

function terminou(pedido) {
  clearTimeout(pedido.prazo)
  if (pedido.elemento && pedido.elemento.onended === pedido.fim) {
    pedido.elemento.onplaying = pedido.elemento.onended = pedido.elemento.onerror = null
  }
  pedido.fonte?.disconnect()
  pedido.ganho?.disconnect()
  if (atual === pedido) {
    atual = null
    proximoAtaque = performance.now() + 180
  }
}

export function pararFoley() {
  const pedido = atual
  atual = null
  if (pedido) {
    pedido.elemento?.pause()
    if (pedido.fonte) {
      pedido.fonte.onended = null
      pedido.fonte.stop()
    }
    terminou(pedido)
  }
  ultimos.clear()
  proximoAtaque = 0
}

function tocarRecorte(pedido, ctx, arquivo, nivel, ritmo, destino) {
  if (atual !== pedido) return
  if (!arquivo || document.hidden || estaMudo() || location.href !== pedido.tela ||
      performance.now() > pedido.vence || (ctx && ctx.state !== 'running')) {
    terminou(pedido)
    return
  }
  if (ctx) {
    const fonte = ctx.createBufferSource()
    const ganho = ctx.createGain()
    pedido.fonte = fonte
    pedido.ganho = ganho
    fonte.buffer = arquivo
    fonte.playbackRate.value = ritmo
    ganho.gain.value = nivel
    fonte.connect(ganho).connect(destino())
    fonte.onended = () => terminou(pedido)
    clearTimeout(pedido.prazo)
    fonte.start()
  } else {
    // O backend serve byte ranges. WebKit/Windows reproduz o URL HTTP
    // diretamente, inclusive em builds que rejeitam blob: para o mesmo MP3.
    let elemento = midias.get(arquivo)
    if (!elemento || elemento.error) {
      elemento = new Audio(arquivo)
      midias.set(arquivo, elemento)
    }
    pedido.elemento = elemento
    pedido.fim = () => terminou(pedido)
    if (elemento.currentTime) elemento.currentTime = 0
    elemento.volume = nivel
    elemento.playbackRate = ritmo
    elemento.onplaying = () => {
      if (document.hidden || estaMudo() || location.href !== pedido.tela) {
        elemento.pause()
        terminou(pedido)
      } else {
        clearTimeout(pedido.prazo)
      }
    }
    elemento.onended = elemento.onerror = pedido.fim
    elemento.play().catch(() => terminou(pedido))
  }
}

export function pararFoleyDaCena(scope) {
  if (atual?.scope === scope) pararFoley()
}

export function pedirFoley(ctx, detalhe, volume, destino, scope) {
  const grupo = familia(detalhe?.species, detalhe?.action)
  const agora = performance.now()
  if (!liberado || !grupo || !volume || atual || agora < proximoAtaque ||
      agora < (ultimos.get(grupo) || 0) || document.hidden || estaMudo() ||
      (!ctx && typeof Audio !== 'function')) return false

  const anterior = ultimaTomada.get(grupo)
  const tomada = anterior ? 3 - anterior : (Math.random() < 0.5 ? 1 : 2)
  ultimaTomada.set(grupo, tomada)
  ultimos.set(grupo, agora + intervaloMs[grupo])
  const caminho = `/sons/foley/${grupo}-${tomada}.mp3`
  // O ronrom acompanha o carinho prolongado. O impacto da bola tem uma
  // janela mais curta para continuar sincronizado ao contato.
  const prazo = grupo === 'bola' ? 250 : grupo === 'ronrom' ? 1100 : 600
  const pedido = { tela: location.href, vence: agora + prazo, scope }
  atual = pedido
  // Um download lento ainda abastece o cache. O ataque pertence só a este gesto.
  pedido.prazo = setTimeout(() => {
    if (atual !== pedido) return
    // O relógio nativo pode avançar antes de o WebKit entregar "playing".
    if (pedido.elemento?.currentTime > 0 && !pedido.elemento.paused) return
    pedido.elemento?.pause()
    terminou(pedido)
  }, prazo)
  const nivel = volume * (0.88 + Math.random() * 0.12)
  const ritmo = (detalhe.species === 'dragao' && grupo === 'asas' ? 0.83 : 1) * (0.97 + Math.random() * 0.06)
  if (ctx) {
    Promise.resolve(carregarAudioPet(ctx, caminho))
      .then(arquivo => tocarRecorte(pedido, ctx, arquivo, nivel, ritmo, destino))
      .catch(() => terminou(pedido))
  } else {
    try {
      tocarRecorte(pedido, null, caminho, nivel, ritmo)
    } catch {
      terminou(pedido)
    }
  }
  return true
}
