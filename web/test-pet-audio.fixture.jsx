// Componentes de produção montados com dados fictícios pelo teste dedicado.
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import House from './src/screens/House'
import PetCanvas from './src/render/PetCanvas'
import { audioCtx, installSounds } from './src/sound'
import { definirMudo } from './src/jogoAudio'
import { GRAVACOES, PASSOS, carregarPassos, carregarVoz, tocarGravacao, tocarPasso } from './src/petAudio'

const raiz = createRoot(document.getElementById('root'))
const buffers = new WeakMap()
const fontes = []
const analisadores = []
if (window.AudioContext) {
  const originalStart = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (...args) {
    fontes.push({ buffer: this.buffer, quando: args[0] ?? 0, rate: this.playbackRate.value })
    return originalStart.apply(this, args)
  }
  const conectar = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (destino, ...args) {
    if (destino === this.context.destination && this.context instanceof AudioContext) {
      const medidor = this.context.createAnalyser()
      medidor.fftSize = 1024
      conectar.call(this, medidor)
      analisadores.push(medidor)
    }
    return conectar.call(this, destino, ...args)
  }
}

function pico(pcm) {
  let valor = 0
  for (const sample of pcm) valor = Math.max(valor, Math.abs(sample))
  return valor
}

async function preparar() {
  for (const [especie, caminhos] of Object.entries(GRAVACOES)) {
    const audios = await carregarVoz(audioCtx(), especie)
    if (audios?.length !== caminhos.length) throw Error('Falha ao decodificar ' + especie)
    audios.forEach((audio, i) => buffers.set(audio, caminhos[i]))
  }
  const passos = await carregarPassos(audioCtx())
  if (passos.length !== PASSOS.length) throw Error('Falha ao decodificar passos')
  passos.forEach((audio, i) => buffers.set(audio, PASSOS[i]))
}

// Web Audio produz PCM real, com as taxas usadas por saídas de celular e PC.
async function medir(especie, tipo, volume, taxa) {
  const ctx = new OfflineAudioContext(1, taxa * 4, taxa)
  const antes = fontes.length
  if (tipo === 'voz') tocarGravacao(ctx, especie, { volume })
  else tocarPasso(ctx, especie, { volume })
  const eventos = fontes.slice(antes).map(f => ({ arquivo: buffers.get(f.buffer), rate: f.rate, quando: f.quando }))
  const audio = await ctx.startRendering()
  return { eventos, pico: pico(audio.getChannelData(0)) }
}

installSounds()
const pet = { species: 'gato', stage: 'filhote', mood: 'feliz', id: 1 }
raiz.render(<PetCanvas pet={pet} />)
window.qa = {
  casa: () => raiz.render(<MemoryRouter initialEntries={['/casa']}><House /></MemoryRouter>),
  preparar, medir, definirMudo,
  limpar: () => { fontes.length = 0 },
  fontes: () => fontes.map(f => buffers.get(f.buffer) || 'reserva'),
  estado: () => audioCtx()?.state,
  nivel: () => Math.max(0, ...analisadores.map(analisador => {
    const pcm = new Float32Array(analisador.fftSize)
    analisador.getFloatTimeDomainData(pcm)
    return pico(pcm)
  })),
}
