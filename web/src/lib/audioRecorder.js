/**
 * Gravador de voz compartilhado pelo chat e pelo diagnostico.
 *
 * O iPhone nao usa MediaRecorder aqui. O Safari historicamente grava AAC/MP4,
 * e regressões do WebKit já produziram MP4 truncado ou sem o fechamento que o
 * servidor precisa. Para voz, PCM mono de 16 kHz resolve a raiz do problema:
 * o arquivo WAV e simples, toca no iPhone e no Android e o servidor consegue
 * conferir a assinatura RIFF sem confiar no nome enviado pelo navegador.
 *
 * O gravador nativo prefere AAC-LC em MP4 para a conversa entre plataformas.
 * WebM e Ogg continuam disponíveis nos aparelhos sem esse encoder.
 */

const MEDIA_FORMATS = [
  ['audio/mp4;codecs=mp4a.40.2', 'm4a'],
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/webm', 'webm'],
  ['audio/ogg;codecs=opus', 'ogg'],
  ['audio/ogg', 'ogg'],
  ['audio/mp4', 'm4a'],
]

export function isIOSDevice(nav = globalThis.navigator) {
  const ua = nav?.userAgent || ''
  return /iPad|iPhone|iPod/.test(ua)
    || (nav?.platform === 'MacIntel' && Number(nav?.maxTouchPoints || 0) > 1)
}

export function extensionForMime(type = '') {
  const value = String(type).toLowerCase()
  if (value.includes('wav')) return 'wav'
  if (value.includes('mp4') || value.includes('aac')) return 'm4a'
  if (value.includes('ogg')) return 'ogg'
  if (value.includes('mpeg') || value.includes('mp3')) return 'mp3'
  return 'webm'
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}

/** Converte blocos Float32 em WAV PCM16 mono, reduzido para voz. */
export function encodeVoiceWav(chunks, inputRate, outputRate = 16000) {
  const total = chunks.reduce((sum, part) => sum + part.length, 0)
  const joined = new Float32Array(total)
  let cursor = 0
  for (const part of chunks) {
    joined.set(part, cursor)
    cursor += part.length
  }

  const safeInputRate = Math.max(8000, Number(inputRate) || 48000)
  const safeOutputRate = Math.min(safeInputRate, Math.max(8000, Number(outputRate) || 16000))
  const ratio = safeInputRate / safeOutputRate
  const sampleCount = Math.max(0, Math.floor(joined.length / ratio))
  const buffer = new ArrayBuffer(44 + sampleCount * 2)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + sampleCount * 2, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, safeOutputRate, true)
  view.setUint32(28, safeOutputRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, sampleCount * 2, true)

  for (let out = 0; out < sampleCount; out++) {
    const start = Math.floor(out * ratio)
    const end = Math.max(start + 1, Math.min(joined.length, Math.floor((out + 1) * ratio)))
    let sum = 0
    for (let i = start; i < end; i++) sum += joined[i]
    const sample = Math.max(-1, Math.min(1, sum / (end - start)))
    view.setInt16(44 + out * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

function stopTracks(stream) {
  try { stream?.getTracks?.().forEach((track) => track.stop()) } catch { /* ja parou */ }
}

export async function createPcmRecorder(stream, preparedContext = null) {
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext
  if (!AudioContextClass) throw new Error('AudioContext indisponível')

  const context = preparedContext || new AudioContextClass()
  try { await context.resume() } catch { /* o estado abaixo confirma */ }
  if (context.state !== 'running') {
    try { await context.close() } catch { /* sem efeito */ }
    throw new Error('O iPhone não iniciou o gravador de voz')
  }

  const source = context.createMediaStreamSource(stream)
  const processor = context.createScriptProcessor?.(4096, 1, 1)
  if (!processor) {
    source.disconnect()
    try { await context.close() } catch { /* sem efeito */ }
    throw new Error('O iPhone não oferece captura PCM')
  }
  const silent = context.createGain()
  silent.gain.value = 0
  const chunks = []
  processor.onaudioprocess = (event) => {
    const input = event.inputBuffer?.getChannelData?.(0)
    if (input?.length) chunks.push(new Float32Array(input))
  }
  source.connect(processor)
  processor.connect(silent)
  silent.connect(context.destination)

  let closed = false
  async function closeGraph() {
    if (closed) return
    closed = true
    processor.onaudioprocess = null
    try { source.disconnect() } catch { /* sem efeito */ }
    try { processor.disconnect() } catch { /* sem efeito */ }
    try { silent.disconnect() } catch { /* sem efeito */ }
    try { await context.close() } catch { /* sem efeito */ }
    stopTracks(stream)
  }

  return {
    kind: 'pcm-wav',
    ext: 'wav',
    mimeType: 'audio/wav',
    async stop() {
      await closeGraph()
      const blob = encodeVoiceWav(chunks, context.sampleRate, 16000)
      return { blob, ext: 'wav', mimeType: 'audio/wav' }
    },
    async cancel() {
      chunks.length = 0
      await closeGraph()
    },
  }
}

// Chromium emits one moof/mdat per timeslice. Windows WebKit needs the
// sample table in moov. Re-index only this single-track AAC layout.
async function indexChromeAac(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const u32 = p => view.getUint32(p)
  function boxes(start, end) {
    const result = []
    while (start < end) {
      const size = u32(start)
      if (size < 8 || start + size > end) throw Error('MP4 box')
      result.push({start, end:start+size, type:String.fromCharCode(...bytes.subarray(start+4,start+8))})
      start += size
    }
    return result
  }
  const children = b => boxes(b.start+8,b.end)
  const raw = b => bytes.subarray(b.start,b.end)
  function words(values) {
    const data = new Uint8Array(values.length*4), target = new DataView(data.buffer)
    values.forEach((v,i) => target.setUint32(i*4,v))
    return data
  }
  function box(type, parts) {
    const body = new Blob(parts)
    return new Blob([words([body.size+8]),type,body])
  }
  const top = boxes(0,bytes.length), [ftyp,moov] = top
  if (ftyp?.type !== 'ftyp' || moov?.type !== 'moov' || top[2]?.type !== 'moof') return blob
  if (children(moov).filter(b => b.type === 'trak').length !== 1) return blob
  const sizes = [], times = [], payload = []
  let ticks = 0
  for (let i=2;i<top.length;i+=2) {
    const fragment=top[i], media=top[i+1]
    if (fragment.type!=='moof' || media?.type!=='mdat') return blob
    const tracks=children(fragment).filter(b=>b.type==='traf')
    if (tracks.length!==1) return blob
    const runs=children(tracks[0]).filter(b=>b.type==='trun')
    if (runs.length!==1) return blob
    const run=runs[0], p=run.start, count=u32(p+12)
    if ((u32(p+8)&0xffffff)!==0x301 || p+20+8*count!==run.end ||
        fragment.start+u32(p+16)!==media.start+8) return blob
    let length=0
    for(let j=p+20;j<run.end;j+=8) {
      const duration=u32(j), size=u32(j+4)
      if (!size || !duration) return blob
      if (times.at(-1)===duration) times[times.length-2]++
      else times.push(1,duration)
      sizes.push(size);length+=size;ticks+=duration
    }
    if(length!==media.end-media.start-8) return blob
    payload.push(bytes.subarray(media.start+8,media.end))
  }
  const track=children(moov).find(b=>b.type==='trak')
  const mdia=children(track).find(b=>b.type==='mdia')
  const mdhd=children(mdia).find(b=>b.type==='mdhd')
  const mvhd=children(moov).find(b=>b.type==='mvhd')
  const scale=b=>u32(b.start+(bytes[b.start+8]===1?28:20))
  const movieTicks=Math.round(ticks*scale(mvhd)/scale(mdhd))
  function rebuild(b) {
    if (b.type==='mvex') return new Blob()
    if (['moov','trak','mdia','minf'].includes(b.type)) return box(b.type,children(b).map(rebuild))
    if (b.type==='stbl') {
      const desc=children(b).find(c=>c.type==='stsd')
      if (String.fromCharCode(...bytes.subarray(desc.start+20,desc.start+24))!=='mp4a') throw Error('AAC')
      return box('stbl',[raw(desc),box('stts',[words([0,times.length/2,...times])]),
        box('stsc',[words([0,1,1,sizes.length,1])]),box('stsz',[words([0,0,sizes.length,...sizes])]),
        box('stco',[words([0,1,ftyp.end+8])])])
    }
    if (['mvhd','mdhd','tkhd'].includes(b.type)) {
      const long=bytes[b.start+8]===1
      const p=b.start+(long?32:24)+(b.type==='tkhd'?4:0)
      const duration=b.type==='mdhd'?ticks:movieTicks
      if(long)view.setBigUint64(p,BigInt(duration));else view.setUint32(p,duration)
    }
    return raw(b)
  }
  return new Blob([raw(ftyp),box('mdat',payload),rebuild(moov)],{type:blob.type})
}

async function startEncoder(recorder, stream) {
  const tracks = stream.getAudioTracks?.() || stream.getTracks()
  const interrupted = new DOMException('Gravação interrompida', 'AbortError')
  let timer, abort, visibility
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(interrupted)
      visibility = () => { if (globalThis.document?.hidden) abort() }
      for (const track of tracks) track.addEventListener?.('ended', abort)
      globalThis.addEventListener?.('pagehide', abort)
      globalThis.document?.addEventListener('visibilitychange', visibility)
      if (tracks.some(track => track.readyState === 'ended')) return abort()
      timer = setTimeout(() => reject(new Error('O encoder não iniciou')), 1500)
      recorder.onstart = resolve
      recorder.onstop = () => reject(new Error('O encoder parou antes de iniciar'))
      recorder.onerror = event => reject(event.error || new Error('Encoder indisponível'))
      recorder.start(250)
    })
  } finally {
    clearTimeout(timer)
    for (const track of tracks) track.removeEventListener?.('ended', abort)
    globalThis.removeEventListener?.('pagehide', abort)
    globalThis.document?.removeEventListener('visibilitychange', visibility)
    recorder.onstart = recorder.onstop = null
  }
}

async function createNativeRecorder(stream, MediaRecorderClass = globalThis.MediaRecorder) {
  if (!MediaRecorderClass) throw new Error('MediaRecorder indisponível')

  const chunks = []
  let recorderError = null
  let recorder
  for (const [mimeType] of [...MEDIA_FORMATS, [null]]) {
    try {
      if (mimeType && MediaRecorderClass.isTypeSupported && !MediaRecorderClass.isTypeSupported(mimeType)) continue
      recorder = mimeType ? new MediaRecorderClass(stream, { mimeType }) : new MediaRecorderClass(stream)
      recorder.ondataavailable = (event) => event.data?.size && chunks.push(event.data)
      await startEncoder(recorder, stream)
      break
    } catch (error) {
      if (recorder) {
        recorder.ondataavailable = recorder.onerror = recorder.onstart = null
        try { if (recorder.state !== 'inactive') recorder.stop() } catch { /* já encerrou */ }
        recorder = null
      }
      chunks.length = 0
      if (!mimeType || error.name === 'AbortError' && (globalThis.document?.hidden ||
          stream.getTracks().some(track => track.readyState === 'ended') || error.message === 'Gravação interrompida')) {
        stopTracks(stream)
        throw error
      }
    }
  }
  recorder.onerror = (event) => { recorderError = event.error || new Error('Falha ao gravar') }

  return {
    kind: 'media-recorder',
    get ext() { return extensionForMime(recorder.mimeType) },
    get mimeType() { return recorder.mimeType || 'audio/webm' },
    stop() {
      return new Promise((resolve, reject) => {
        if (recorder.state === 'inactive') {
          stopTracks(stream)
          reject(recorderError || new Error('A gravação já estava parada'))
          return
        }
        let done = false
        const finish = async () => {
          if (done) return
          done = true
          clearTimeout(timeout)
          stopTracks(stream)
          if (recorderError) return reject(recorderError)
          const mimeType = recorder.mimeType || chunks[0]?.type || 'audio/webm'
          let blob = new Blob(chunks, { type: mimeType })
          if (mimeType.includes('mp4a.40.2') && !isIOSDevice()) {
            try { blob = await indexChromeAac(blob) } catch { /* conservar o arquivo original */ }
          }
          resolve({
            blob,
            ext: extensionForMime(mimeType),
            mimeType,
          })
        }
        recorder.ondataavailable = (event) => {
          if (event.data?.size) chunks.push(event.data)
        }
        recorder.onstop = finish
        const timeout = setTimeout(finish, 3000)
        try { recorder.stop() } catch (error) { recorderError = error; finish() }
      })
    },
    async cancel() {
      chunks.length = 0
      recorder.ondataavailable = () => {}
      recorder.onstop = () => stopTracks(stream)
      try { if (recorder.state !== 'inactive') recorder.stop(); else stopTracks(stream) } catch { stopTracks(stream) }
    },
  }
}

/**
 * Deve ser chamado sincronicamente no toque, antes de pedir a permissao. Assim
 * o AudioContext do iPhone nasce com ativacao do usuario, nao depois do modal.
 */
export function prepareIOSAudioContext(nav = globalThis.navigator) {
  if (!isIOSDevice(nav)) return null
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext
  if (!AudioContextClass) return null
  try {
    const context = new AudioContextClass()
    Promise.resolve(context.resume()).catch(() => {})
    return context
  } catch {
    return null
  }
}

export async function startVoiceCapture(stream, { preparedContext = null, nav = globalThis.navigator } = {}) {
  if (isIOSDevice(nav)) {
    try {
      return await createPcmRecorder(stream, preparedContext)
    } catch (pcmError) {
      try { await preparedContext?.close?.() } catch { /* sem efeito */ }
      // Plano B para iPhone antigo sem ScriptProcessor. Ainda e melhor tentar o
      // gravador nativo do que deixar o botao morrer sem uma alternativa.
      try { return await createNativeRecorder(stream) } catch { throw pcmError }
    }
  }
  try { await preparedContext?.close?.() } catch { /* sem efeito */ }
  return createNativeRecorder(stream)
}

export function supportsVoiceRecording() {
  const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext
  return typeof globalThis.MediaRecorder !== 'undefined' || !!AudioContextClass
}
