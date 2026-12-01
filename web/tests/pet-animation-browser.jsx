import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import PetCanvas, { drawPet } from '../src/render/PetCanvas'
import { drawHousePet } from '../src/render/room'
import { Painter } from '../src/render/pixel'
import { CODIGOS_ESPECIE } from '../src/render/petRig'

function conferir(condicao, mensagem) {
  if (!condicao) throw Error(mensagem)
}

function contarCor(canvas, r, g, b) {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  let total = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === r && data[i + 1] === g && data[i + 2] === b && data[i + 3] === 255) total++
  }
  return total
}

function testar() {
  let t = 1000, proximo = 0, chamados = 0, sons = 0, toques = 0, cuidados = 0
  const pendentes = new Map()
  const movimento = new EventTarget()
  movimento.matches = true
  window.matchMedia = () => movimento
  window.casalSound = () => { sons++ }
  Object.defineProperty(performance, 'now', { value: () => t })
  window.requestAnimationFrame = fn => { pendentes.set(++proximo, fn); return proximo }
  window.cancelAnimationFrame = id => pendentes.delete(id)
  function avancar(ms) {
    t += ms
    const callbacks = [...pendentes.values()]
    pendentes.clear()
    callbacks.forEach(fn => fn(t))
  }

  const pet = { id: 2, species: 'gato', stage: 'adulto', colors: ['#d43bb8', '#aca4cb', '#fbede7'] }
  const host = document.getElementById('palco')
  const root = createRoot(host)
  function mostrar(action, actionKey = 1) {
    flushSync(() => root.render(<PetCanvas pet={{ ...pet, action, actionKey }}
      onCall={() => { chamados++ }} onPoke={() => { toques++ }} onInspect={() => { cuidados++ }} />))
  }
  mostrar('escovar')
  const canvas = host.querySelector('canvas')
  conferir(contarCor(canvas, 233, 160, 94) > 0, 'escova ausente no palco')
  const escovado = canvas.toDataURL()
  avancar(3000)
  conferir(!pendentes.size && canvas.toDataURL() === escovado, 'palco reduzido continuou animando')
  const rect = canvas.getBoundingClientRect()
  const dedo = { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0 }
  const noFundo = { ...dedo, clientX: rect.left + 2, clientY: rect.top + 2 }
  canvas.dispatchEvent(new PointerEvent('pointerdown', noFundo))
  conferir(chamados === 0, 'pressionar o fundo ainda permite cancelar')
  canvas.dispatchEvent(new PointerEvent('pointerup', noFundo))
  conferir(chamados === 1 && !sons && canvas.toDataURL() === escovado, 'chamado antecipou a confirmação da tela')
  canvas.dispatchEvent(new PointerEvent('pointerup', dedo))
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
  let pe = pixels.length - 4
  while (pe >= 0 && !(pixels[pe] === 212 && pixels[pe + 1] === 59 && pixels[pe + 2] === 184)) pe -= 4
  conferir(pe >= 0, 'corpo ausente')
  const noPet = {
    ...dedo,
    clientX: rect.left + ((pe / 4) % canvas.width + 0.5) * rect.width / canvas.width,
    clientY: rect.top + (Math.floor(pe / 4 / canvas.width) + 0.5) * rect.height / canvas.height,
  }
  canvas.dispatchEvent(new PointerEvent('pointerdown', noPet))
  conferir(cuidados === 0, 'cuidados abriram antes de soltar')
  canvas.dispatchEvent(new PointerEvent('pointerup', noPet))
  conferir(cuidados === 1, 'um toque no animal deve abrir os cuidados')
  conferir(toques === 1 && chamados === 1, 'tocar no animal chamou o servidor pelo cenário')
  mostrar('chamar')
  conferir(contarCor(canvas, 255, 216, 107) > 0 && canvas.toDataURL() !== escovado, 'chamado sem resposta estática')
  mostrar(undefined)
  movimento.matches = false
  movimento.dispatchEvent(new Event('change'))
  conferir(pendentes.size === 1, 'a troca da preferência deve iniciar um só RAF')
  mostrar('chamar', 2)
  const areaInicial = contarCor(canvas, 212, 59, 184)
  for (let i = 0; i < 48; i++) avancar(40)
  conferir(contarCor(canvas, 212, 59, 184) > areaInicial * 1.25, 'o chamado confirmado não aproximou o animal')
  root.unmount()
  conferir(!pendentes.size, 'RAF sobreviveu à desmontagem')

  const sala = new Painter(document.createElement('canvas'))
  sala.resize(160, 120)
  function naCasa(action, tempo) {
    sala.clear()
    drawHousePet(sala, { ...pet, col: 0, row: 0, action }, { x: 80, y: 75 }, tempo)
    return sala.canvas.toDataURL()
  }
  const sentado = naCasa('sentar', 0)
  conferir(contarCor(sala.canvas, 212, 59, 184) > 0, 'sprite da casa vazio')
  conferir(naCasa('deitar', 33) === sentado, 'a casa saltou entre duas poses')
  conferir(naCasa('deitar', 275) !== sentado, 'o tween da casa não chegou à nova pose')
  movimento.matches = true
  const casaEscova = naCasa('escovar', 310)
  conferir(contarCor(sala.canvas, 233, 160, 94) > 0 && casaEscova === naCasa('escovar', 5300), 'escova reduzida na casa')
  const casaChama = naCasa('chamar', 5400)
  conferir(contarCor(sala.canvas, 255, 216, 107) > 0 && casaChama !== casaEscova, 'chamado reduzido na casa')
  for (const species of CODIGOS_ESPECIE) {
    for (const stage of ['filhote', 'adulto']) {
      for (const [action, cor] of [['escovar', [233, 160, 94]], ['chamar', [255, 216, 107]]]) {
        sala.clear()
        drawHousePet(sala, { ...pet, species, stage, action, col: 0, row: 0 }, { x: 80, y: 75 }, 5500)
        conferir(contarCor(sala.canvas, ...cor) > 0, [species, stage, action].join(' / '))
      }
    }
  }
  // Consumidores sem motor (prévia, corrida, bancada) podem consultar um
  // instante arbitrário, inclusive voltar ao mesmo instante exatamente.
  movimento.matches = false
  const quadro = tempo => {
    sala.clear()
    const marcos = drawPet(sala, { ...pet, action: 'andar' }, tempo)
    conferir(marcos.focinho.every(Number.isFinite), 'âncora da boca inválida')
    return sala.canvas.toDataURL()
  }
  const original = quadro(850)
  conferir(quadro(100) !== original && quadro(850) === original, 'drawPet perdeu a amostragem por tempo')
}

try {
  testar()
  document.body.dataset.petTest = 'ok'
} catch (erro) {
  document.getElementById('resultado').textContent = String(erro.stack || erro)
}
