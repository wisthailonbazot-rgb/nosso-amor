const interval = 1000 / 30
const minRatio = .85
const windowMs = 1600
const recoveryMs = 12000

export function createLotCadence(deviceRatio) {
  const initialRatio = Math.min(deviceRatio, 1.75)
  let level = 0
  const ratio = () => Math.min(initialRatio, Math.max(minRatio, initialRatio - level * .25))
  let previous = null, nextPaint = 0
  let samples = 0, slow = 0, fast = 0, duration = 0
  let lastSlowMean = 0, improvingWindows = 0, healthyMs = 0, requiredHealthyMs = recoveryMs
  let sinceRaise = Infinity

  function reset() {
    previous = null
    nextPaint = 0
    samples = slow = fast = duration = healthyMs = improvingWindows = 0
  }

  function sample(gap) {
    samples++
    if (gap >= 42) slow++
    if (gap <= 33) fast++
    duration += Math.min(gap, 100)
    if (duration < windowMs) return

    const mean = duration / samples
    sinceRaise += duration
    healthyMs = level && fast >= samples * .90 && mean <= 32 ? healthyMs + duration : 0
    const underPressure = slow >= samples * .65
    // Só experimentar outro corte se duas janelas confirmarem que reduzir
    // pixels melhorou a cadência e o lote ainda estiver lento.
    improvingWindows = underPressure && mean < lastSlowMean * .88 ? improvingWindows + 1 : 0
    if (underPressure && ratio() > minRatio && (!lastSlowMean || improvingWindows >= 2)) {
      level++
      lastSlowMean = mean
      improvingWindows = 0
      if (sinceRaise <= windowMs * 3) requiredHealthyMs = Math.min(60000, requiredHealthyMs * 2)
      sinceRaise = Infinity
    } else if (healthyMs >= requiredHealthyMs) {
      level--
      lastSlowMean = 0
      healthyMs = 0
      if (Number.isFinite(sinceRaise)) requiredHealthyMs = recoveryMs
      sinceRaise = 0
    }
    samples = slow = fast = duration = 0
  }

  function shouldPaint(now) {
    const gap = previous === null ? 0 : now - previous
    previous = now
    if (gap > 0) sample(gap)

    // Perto de 30 Hz perder uma oportunidade dobra o intervalo entre desenhos.
    if (gap >= 28) {
      nextPaint = now + interval
      return true
    }
    if (now + .75 < nextPaint) return false
    nextPaint = !nextPaint || now - nextPaint > interval ? now + interval : nextPaint + interval
    return true
  }

  return {shouldPaint, reset, get ratio() { return ratio() }}
}
