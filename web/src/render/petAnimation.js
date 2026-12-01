import { Easing, Tween } from '@tweenjs/tween.js'
import { CLIPES, poseEm, poseNaFase } from './petRig.js'

let consulta
export function preferenciaDeMovimento() {
  return consulta ??= globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')
}

// O rig expressa os deslocamentos em unidades do animal. Assim uma mudança de
// profundidade ou de resolução durante a transição não desloca patas e focinho.
const canais = [
  'corpoX', 'corpoY', 'corpoAng', 'corpoEsticar', 'corpoAchatar',
  'cabecaX', 'cabecaY', 'cabecaAng', 'caudaAng', 'asaAng', 'asaAbrir',
  'orelhaAng', 'olhos', 'voo', 'deitado', 'sentado',
]
const misturar = (a, b, peso) => a + (b - a) * peso

function misturarPose(origem, alvo, peso) {
  for (const canal of canais) alvo[canal] = misturar(origem[canal], alvo[canal], peso)
  for (const [i, pe] of alvo.pes.entries()) {
    pe.x = misturar(origem.pes[i].x, pe.x, peso)
    pe.y = misturar(origem.pes[i].y, pe.y, peso)
  }
  // Uma cauda no fim do ciclo já está perto do início do próximo. Misturar
  // ângulos em linha reta a faria dar uma volta inteira na troca de marcha.
  const x = misturar(Math.cos(origem.caudaOnda) * origem.caudaAmp, Math.cos(alvo.caudaOnda) * alvo.caudaAmp, peso)
  const y = misturar(Math.sin(origem.caudaOnda) * origem.caudaAmp, Math.sin(alvo.caudaOnda) * alvo.caudaAmp, peso)
  alvo.caudaOnda = Math.atan2(y, x)
  alvo.caudaAmp = Math.hypot(x, y)
  if (peso < 0.5) alvo.boca = origem.boca
  return alvo
}

/** Um motor por animal visível. O canvas fornece seu próprio relógio em ms. */
export function criarAnimacaoPet() {
  let especie, id, clipe, chave, tempoClipe, anterior, pose, origem, transicao
  let eraReduzido = false
  const mistura = { peso: 1 }

  return {
    amostrar(nome, plano, t, pet, reduzido) {
      const novo = !pose || plano.codigo !== especie || pet.id !== id || t < anterior
      const chaveAcao = pet.action ? pet.actionKey : undefined
      if (novo || nome !== clipe || chaveAcao !== chave) {
        especie = plano.codigo
        id = pet.id
        clipe = nome
        chave = chaveAcao
        tempoClipe = 0
        if (novo && pet.actionKey == null) {
          // Dois moradores que entram juntos não respiram nem piscam em uníssono.
          const faseInicial = nome === 'parado' && Number.isSafeInteger(id) ? (id * 281) % CLIPES.parado.dur : 0
          tempoClipe = pet.fase ?? faseInicial
        }
        origem = novo || reduzido ? null : pose
        if (origem) {
          mistura.peso = 0
          transicao = new Tween(mistura).to({ peso: 1 }, 220).easing(Easing.Sinusoidal.InOut).start(t)
        }
      } else if (eraReduzido && !reduzido) {
        tempoClipe = 0.15 * CLIPES[nome].dur / (plano.velPasso || 1)
      } else if (!reduzido) {
        // Integrar a velocidade deste intervalo evita refazer a fase acumulada
        // quando a passada acelera no meio do clipe.
        tempoClipe += (t - anterior) * Math.max(0.15 / (plano.velPasso || 1), pet.velocidade || 1)
      }
      eraReduzido = reduzido
      anterior = t
      if (reduzido) {
        origem = null
        pose = poseNaFase(nome, plano, 0.15)
      } else {
        const terminou = CLIPES[nome].loop === false && tempoClipe * (plano.velPasso || 1) >= CLIPES[nome].dur
        pose = terminou ? poseNaFase(nome, plano, 1) : poseEm(nome, plano, tempoClipe)
        if (origem) {
          transicao.update(t)
          if (mistura.peso < 1) pose = misturarPose(origem, pose, mistura.peso)
          else origem = null
        }
      }
      return pose
    },
  }
}

// O lote recria o objeto pet a cada quadro e compartilha o canvas de rascunho.
// A identidade é o id dentro do canvas da cena. Os dois mapas só retêm animais
// vistos neste quadro ou no anterior, inclusive quando a ordem de desenho muda.
const cenas = new WeakMap()
export function animacaoNaCasa(painter, id, t) {
  if (id == null) return null
  let cena = cenas.get(painter)
  if (!cena) {
    cena = { t, atuais: new Map(), anteriores: new Map() }
    cenas.set(painter, cena)
  }
  if (cena.t !== t) {
    const livres = cena.anteriores
    livres.clear()
    cena.anteriores = cena.atuais
    cena.atuais = livres
    cena.t = t
  }
  const motor = cena.atuais.get(id) ?? cena.anteriores.get(id) ?? criarAnimacaoPet()
  cena.atuais.set(id, motor)
  return motor
}
