// Componentes de produção montados com dados fictícios pelo teste dedicado.
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import House from './src/screens/House'
import PetCanvas from './src/render/PetCanvas'
import { audioCtx, installSounds } from './src/sound'
import { definirMudo } from './src/jogoAudio'
import { GRAVACOES, PASSOS, carregarAudioPet, carregarPassos, carregarVoz, tocarGravacao, tocarPasso } from './src/petAudio'

const raiz = createRoot(document.getElementById('root'))
const buffers = new WeakMap()
const fontes = []
const saidas = new WeakMap()
let medidor
const conectarSaidaMedidor = window.AudioNode?.prototype.connect
let atrasoNoRuido = 0

function saidaDoTeste(ctx) {
  if (!saidas.has(ctx)) {
    const saida = ctx.createGain()
    conectarSaidaMedidor.call(saida, ctx.destination)
    saidas.set(ctx, saida)
  }
  return saidas.get(ctx)
}
if (window.AudioContext) {
  const originalStart = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (...args) {
    fontes.push({ buffer: this.buffer, quando: args[0] ?? this.context.currentTime, rate: this.playbackRate.value, loop: this.loop })
    return originalStart.apply(this, args)
  }
  const criarBuffer = AudioContext.prototype.createBuffer
  AudioContext.prototype.createBuffer = function (...args) {
    if (atrasoNoRuido && args[0] === 1 && args[1] === this.sampleRate) {
      const fim = performance.now() + atrasoNoRuido
      atrasoNoRuido = 0
      while (performance.now() < fim) { /* A thread de áudio continua renderizando. */ }
    }
    return criarBuffer.apply(this, args)
  }
  AudioNode.prototype.connect = function (destino, ...args) {
    if (destino === this.context.destination && this.context instanceof AudioContext) {
      conectarSaidaMedidor.call(this, saidaDoTeste(this.context), ...args)
      return destino
    }
    return conectarSaidaMedidor.call(this, destino, ...args)
  }
}

async function prepararMedidor() {
  const ctx = audioCtx()
  const response = await fetch('/pet-audio-meter.js')
  if (!response.ok) throw Error('Medidor de teste indisponível')
  const url = URL.createObjectURL(await response.blob())
  try { await ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
  // O worklet observa a mesma mixagem que vai ao destino e emite zeros no ramo de medição.
  medidor = new AudioWorkletNode(ctx, 'pet-audio-meter', { channelCount: 1, channelCountMode: 'explicit' })
  saidaDoTeste(ctx).connect(medidor)
  conectarSaidaMedidor.call(medidor, ctx.destination)
  await new Promise(resolve => { medidor.port.onmessage = resolve })
}

function medirSaida(inicio, segundos = 1) {
  const taxa = audioCtx().sampleRate
  const start = Math.round(inicio * taxa)
  return new Promise((resolve, reject) => {
    const limite = setTimeout(() => reject(Error('O relógio de áudio não completou a janela de medição.')), 8000)
    medidor.port.onmessage = ({ data }) => {
      clearTimeout(limite)
      if (data.error) reject(Error(data.error))
      else resolve(data)
    }
    medidor.port.postMessage({ start, end: start + Math.round(segundos * taxa) })
  })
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

async function medidasDasTomadas() {
  const medidas = {}
  for (const path of [...Object.values(GRAVACOES).flat(), ...PASSOS]) {
    const buffer = await carregarAudioPet(audioCtx(), path)
    let energia = 0
    for (let canal = 0; canal < buffer.numberOfChannels; canal++) {
      for (const v of buffer.getChannelData(canal)) energia += v*v
    }
    // Pontos na mesma posição temporal permitem comparar a forma de onda sem
    // transferir todo o PCM entre o navegador e o runner.
    const onda = []
    const mono = buffer.getChannelData(0)
    for (let i = 0; i < mono.length; i += 31) onda.push(mono[i])
    medidas[path] = { canais: buffer.numberOfChannels, duracao: buffer.duration, onda,
      rms: Math.sqrt(energia / (buffer.length * buffer.numberOfChannels)) }
  }
  return medidas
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
  preparar, medir, medidasDasTomadas, definirMudo, prepararMedidor, medirSaida,
  agora: () => audioCtx().currentTime,
  ultimoInicio: () => fontes.at(-1)?.quando,
  ultimoEmLoop: () => fontes.at(-1)?.loop,
  atrasarPrimeiroRuido: ms => { atrasoNoRuido = ms },
  limpar: () => { fontes.length = 0 },
  fontes: () => fontes.map(f => buffers.get(f.buffer) || 'reserva'),
  estado: () => audioCtx()?.state,
}
