const normalLimit = 1.65
const closeLimit = 2.75
const pixelBudget = 1250000

export function createGardenResolution() {
  let close = false
  let limit = normalLimit
  let lateFrames = 0

  return {
    ratio(width, height, deviceRatio) {
      return Math.min(deviceRatio || 1, limit, Math.sqrt(pixelBudget / (width * height)))
    },

    update(isClose, frameMs, renderedRatio) {
      if (isClose !== close) {
        close = isClose
        lateFrames = 0
        limit = close ? closeLimit : normalLimit
        return true
      }
      if (!close || renderedRatio <= normalLimit || frameMs <= 0) return false

      // A tela de toque desenha a 30 fps. Um quadro isolado durante um gesto
      // não reduz a nitidez do rosto. Atrasos repetidos reduzem um degrau.
      if (frameMs < 45) lateFrames = Math.max(0, lateFrames - 1)
      else lateFrames += frameMs > 75 ? 2 : 1
      if (lateFrames < 8) return false

      lateFrames = 0
      limit = Math.max(normalLimit, renderedRatio - 0.4)
      return true
    },
  }
}
