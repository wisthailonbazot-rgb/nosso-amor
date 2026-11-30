import { audioCtx } from '../sound.js'
import { aoMudarMudo, estaMudo } from '../jogoAudio.js'
import { carregarAudioPet } from '../petAudio.js'

const tracks = { water: '/sons/ambiente/fonte.mp3', music: '/sons/ambiente/vitrola.mp3' }
const silence = '/sons/ambiente/silencio.mp3'
let selectedRoom

function isControlGesture(input) {
  const event = input?.nativeEvent ?? input
  if (!(event instanceof Event) || !event.isTrusted || !event.eventPhase || navigator.userActivation?.isActive === false) return false
  if (event.type === 'keydown') return !event.repeat && ['Enter', ' '].includes(event.key)
  return ['click', 'pointerup'].includes(event.type) && event.button === 0
}

// WebKit sem AudioContext libera cada elemento no gesto. A faixa de preparação
// contém apenas zeros. O mesmo elemento recebe o MP3 audível após a confirmação.
function preparePlayer() {
  const element = new Audio(silence)
  const ready = element.play().then(() => {
    element.pause()
    return true
  }, () => false)
  return { element, ready }
}

/**
 * Uma instância por montagem do cômodo. Dentro do clique do interruptor,
 * unlock(event) antes do await. Depois, setState({ water, music }) com o
 * estado completo confirmado. No cleanup, dispose(). Um GET sozinho é silencioso.
 */
export function createRoomAmbience(onArmedChange) {
  selectedRoom?.dispose()
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  const playing = new Map()
  const players = new Map()
  let disposed = false
  let armed = false
  let context
  let ready

  function setArmed(value) {
    if (armed === value) return
    armed = value
    onArmedChange?.(value)
  }

  function stop(key) {
    const track = playing.get(key)
    if (!track) return
    playing.delete(key)
    if (track.element) {
      track.element.onerror = track.element.onpause = track.element.onended = null
      track.element.pause()
    }
    if (track.source) {
      track.source.stop()
      track.source.disconnect()
      track.gain.disconnect()
    }
  }

  function silenceRoom() {
    for (const key of playing.keys()) stop(key)
    for (const { element } of players.values()) {
      element.pause()
      element.removeAttribute('src')
      element.load()
    }
    players.clear()
    ready = null
    setArmed(false)
  }

  function checkPreferences() {
    if (document.hidden || estaMudo()) silenceRoom()
  }

  function onContextChange() {
    if (context?.state !== 'running') silenceRoom()
  }

  function unlock(event) {
    if (disposed || !isControlGesture(event) || document.hidden || estaMudo()) return false
    if (!context) {
      context = audioCtx()
      context?.addEventListener('statechange', onContextChange, options)
    }
    if (context) {
      ready = context.state === 'running' ? Promise.resolve(true)
        : context.resume().then(() => true, () => false)
      const attempt = ready
      attempt.then(ok => { if (!ok && ready === attempt) silenceRoom() })
    } else {
      if (typeof Audio !== 'function') return false
      for (const key of Object.keys(tracks)) {
        const player = players.get(key)
        if (player) continue
        const next = preparePlayer()
        players.set(key, next)
        next.ready.then(ok => { if (!ok && players.get(key) === next) silenceRoom() })
      }
    }
    setArmed(true)
    return true
  }

  function current(key, track) {
    return armed && playing.get(key) === track && !document.hidden && !estaMudo()
  }

  async function start(key) {
    const track = {}
    playing.set(key, track)
    try {
      if (context) {
        const [running, buffer] = await Promise.all([ready, carregarAudioPet(context, tracks[key], { tentarAgora: true })])
        if (!current(key, track)) return
        if (!running || !buffer || context.state !== 'running') { silenceRoom(); return }
        const source = context.createBufferSource()
        const gain = context.createGain()
        source.buffer = buffer
        source.loop = true
        gain.gain.setValueAtTime(0, context.currentTime)
        gain.gain.linearRampToValueAtTime(1, context.currentTime + 0.25)
        source.connect(gain).connect(context.destination)
        source.start()
        Object.assign(track, { source, gain })
      } else {
        const player = players.get(key)
        if (!await player.ready || !current(key, track)) return
        const element = player.element
        element.src = tracks[key]
        element.loop = true
        track.element = element
        element.onerror = element.onended = () => { if (current(key, track)) silenceRoom() }
        element.onpause = () => { if (element.paused && current(key, track)) silenceRoom() }
        await element.play()
      }
    } catch {
      if (playing.get(key) === track) silenceRoom()
    } finally {
      if (playing.get(key) === track && !track.element && !track.source) playing.delete(key)
    }
  }

  function setState(state) {
    if (!armed || disposed || !state) return
    checkPreferences()
    if (!armed) return
    for (const key of Object.keys(tracks)) {
      if (state[key] !== true) stop(key)
      else if (!playing.has(key)) void start(key)
    }
  }

  const unsubscribe = aoMudarMudo(checkPreferences)
  document.addEventListener('visibilitychange', checkPreferences, options)
  document.addEventListener('freeze', silenceRoom, options)
  window.addEventListener('pagehide', silenceRoom, options)
  window.addEventListener('storage', checkPreferences, options)

  function dispose() {
    if (disposed) return
    disposed = true
    silenceRoom()
    unsubscribe()
    listeners.abort()
    if (selectedRoom === controller) selectedRoom = null
  }

  const controller = { unlock, setState, dispose }
  selectedRoom = controller
  return controller
}
