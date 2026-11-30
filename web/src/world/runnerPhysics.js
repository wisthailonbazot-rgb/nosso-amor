const GRAVIDADE = 0.42
export const IMPULSO = -6.4
export const VEL_INICIAL = 1.5
export const TETO_PONTOS = 40 // igual ao teto do servidor em `JOGOS`

export const PET_X = 60
/**
 * O que vem vindo pela pista.
 *
 *   pedra    — baixo: tem que PULAR
 *   tronco   — baixo e largo: pular, e o pulo precisa ser no tempo certo
 *   galho    — ALTO: pular não adianta, tem que ABAIXAR
 *   abelha   — alta e balançando: também é de abaixar
 *   petisco  — ponto, no chão
 *   ossinho  — ponto, no alto: só pega pulando
 *
 * Ter obstáculo alto é o que dá sentido ao abaixar. Sem ele, abaixar seria um
 * botão a mais sem motivo — e o jogo continuaria sendo "toque pra pular".
 */
const TIPOS = {
  pedra: { altura: 'baixo', pontos: 0, alcance: 7, alturaPx: 14 },
  tronco: { altura: 'baixo', pontos: 0, alcance: 11, alturaPx: 12 },
  galho: { altura: 'alto', pontos: 0 },
  abelha: { altura: 'alto', pontos: 0 },
  petisco: { altura: 'baixo', pontos: 1 },
  ossinho: { altura: 'alto', pontos: 1 }
}

export const nascer = (x, tipo) => ({ x, tipo, pego: false })

/** Sorteia o que vem, apertando conforme o placar sobe. */
function sortear(pontos) {
  const r = Math.random()
  if (r < 0.34) return pontos > 6 && Math.random() < 0.4 ? 'ossinho' : 'petisco'
  if (r < 0.56) return 'pedra'
  if (r < 0.72) return 'tronco'
  // os de abaixar só entram depois que a pessoa pegou o jeito de pular
  if (pontos < 3) return 'pedra'
  return r < 0.87 ? 'galho' : 'abelha'
}

export function tickRunner(j, width, onScore, onHit, finish) {
  j.vy += GRAVIDADE
  j.y = Math.min(0, j.y + j.vy)
  if (j.y >= 0) {
    j.y = 0
    j.vy = 0
    j.noAr = false
  }

  // acelera devagar: o jogo aperta sozinho sem precisar de fases
  j.vel = Math.min(4.2, VEL_INICIAL + j.pontos * 0.07)
  j.distancia += j.vel
  for (const c of j.coisas) c.x -= j.vel
  j.coisas = j.coisas.filter((c) => c.x > -30)

  j.proxima -= j.vel
  if (j.proxima <= 0) {
    j.coisas.push(nascer(width + 20, sortear(j.pontos)))
    // espaço mínimo cresce com a velocidade, senão vira impossível
    j.proxima = 90 + Math.random() * 70 + j.vel * 14
  }

  if (j.piscando > 0) j.piscando -= 1
  if (j.abaixado > 0) j.abaixado -= 1

  // Caixa de colisão do bichinho: estreita de propósito. Larga demais, o jogo
  // parece injusto ("passei longe e perdi") — e injusto é o que faz largar.
  const petX = PET_X
  const noAlto = j.y < -14 // pulou o bastante pra passar por cima
  const agachado = j.abaixado > 0 && !j.noAr
  for (const c of j.coisas) {
    if (c.pego) continue
    const regra = TIPOS[c.tipo]
    if (regra.alcance !== undefined) {
      if (Math.abs(c.x - petX) > regra.alcance) continue
    } else if (c.x > petX + 12 || c.x < petX - 14) continue

    // Quem escapa de quê: do obstáculo BAIXO se escapa pulando; do ALTO,
    // abaixando. É a regra inteira do jogo, num lugar só.
    if (regra.pontos) {
      // ponto: o de cima só é alcançado no ar, o de baixo só no chão
      const alcancou = regra.altura === 'alto' ? noAlto : !noAlto && !agachado
      if (!alcancou) continue
      c.pego = true
      j.pontos = Math.min(TETO_PONTOS, j.pontos + regra.pontos)
      onScore(j)
      if (j.pontos >= TETO_PONTOS) return finish(j)
    } else if (j.piscando <= 0) {
      const escapou = regra.altura === 'alto' ? agachado : -j.y >= regra.alturaPx
      if (escapou) continue
      c.pego = true
      j.vidas -= 1
      j.piscando = 40
      onHit(j)
      if (j.vidas <= 0) return finish(j)
    }
  }
}

// Simulation units are the original 320-wide art plane at 60 ticks per second.
// Read active time from the pausable clock, never wall-clock or display refresh.
export function advanceRunner(j, now, tick) {
  const step = 1000 / 60
  j.saldo += Math.min(250, Math.max(0, now - j.simTime))
  j.simTime = now
  while (j.rodando && j.saldo + 1e-8 >= step) {
    j.saldo = Math.max(0, j.saldo - step)
    tick(j)
  }
}
