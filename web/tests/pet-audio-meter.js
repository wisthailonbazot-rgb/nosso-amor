// Mede o PCM na saída do jogo. O histórico independe do event loop da página.
class PetAudioMeter extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ring = new Float32Array(sampleRate * 16)
    this.firstFrame = currentFrame
    this.requests = []
    this.port.onmessage = ({ data }) => this.requests.push(data)
  }

  process(inputs, outputs) {
    const input = inputs[0][0]
    const frames = outputs[0][0].length
    const end = currentFrame + frames
    if (!this.ready) {
      this.ready = true
      this.firstFrame = currentFrame
      this.port.postMessage({ ready: true })
    }
    for (let i = 0; i < frames; i++) this.ring[(currentFrame + i) % this.ring.length] = input?.[i] ?? 0
    for (const request of this.requests) {
      if (request.end > end) continue
      if (request.start < Math.max(this.firstFrame, end - this.ring.length)) {
        this.port.postMessage({error: 'A janela solicitada começa antes do histórico do medidor.'})
      } else {
        let peak = 0, energy = 0, audible = 0
        for (let frame = request.start; frame < request.end; frame++) {
          const amplitude = Math.abs(this.ring[frame % this.ring.length])
          peak = Math.max(peak, amplitude)
          energy += amplitude * amplitude
          if (amplitude > 0.001) audible++
        }
        const rms = Math.sqrt(energy / (request.end - request.start))
        this.port.postMessage({ peak, rms, audibleMs: 1000 * audible / sampleRate })
      }
    }
    this.requests = this.requests.filter(request => request.end > end)
    return true
  }
}
registerProcessor('pet-audio-meter', PetAudioMeter)
