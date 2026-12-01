const normalLimit = 1.65
const closeLimit = 2.75
const pixelBudget = 1250000

export function createGardenResolution() {
  let close = false
  let limit = normalLimit
  let bodyLimit = normalLimit
  let lateFrames = 0
  let stableFrames = 0

  return {
    ratio(width, height, deviceRatio) {
      return Math.min(deviceRatio || 1, limit, Math.sqrt(pixelBudget / (width * height)))
    },

    update(isClose, frameMs, renderedRatio) {
      if (isClose !== close) {
        close = isClose
        lateFrames = 0
        stableFrames = 0
        limit = close ? closeLimit : bodyLimit
        return true
      }
      if (frameMs <= 0) return false
      const floor = close ? normalLimit : 1
      if (!close && bodyLimit < normalLimit) {
        if (frameMs <= 38) stableFrames++
        else stableFrames = frameMs >= 75 ? 0 : Math.max(0, stableFrames - 5)
        // Volte à nitidez habitual por etapas quando a carga transitória passar.
        if (stableFrames >= 180) {
          stableFrames = 0
          bodyLimit = limit = Math.min(normalLimit, bodyLimit + 0.2)
          return true
        }
      }
      if (renderedRatio <= floor) return false

      // A tela de toque desenha a 30 fps. Um quadro isolado durante um gesto
      // não reduz a nitidez do rosto. Atrasos repetidos reduzem um degrau.
      if (frameMs < (close ? 45 : 55)) lateFrames = Math.max(0, lateFrames - 1)
      else lateFrames += frameMs > 75 ? 2 : 1
      if (lateFrames < (close ? 8 : 18)) return false

      lateFrames = 0
      limit = Math.max(floor, renderedRatio - (close ? 0.4 : 0.25))
      if (!close) bodyLimit = limit
      stableFrames = 0
      return true
    },
  }
}
