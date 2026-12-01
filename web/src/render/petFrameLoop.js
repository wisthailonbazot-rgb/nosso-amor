// draw(nowMs, dtMs) devolve zero para continuar, um atraso para uma
// mudança pontual ou nada para dormir até a próxima interação.
export function createPetFrameLoop(element, draw, fps = 60, onSuspend) {
  let frame = 0, timer = 0, previous = null, due = 0
  let lastRaf = null
  let visible = true, parked = false, closed = false
  const interval = 1000 / fps
  const available = () => !closed && visible && !parked && !document.hidden

  function stop() {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    frame = timer = 0
    lastRaf = null
    previous = null
    due = 0
  }
  function refresh() {
    if (!available() || frame) return
    clearTimeout(timer)
    timer = 0
    frame = requestAnimationFrame(tick)
  }
  function paint(now) {
    const frameMs = previous === null ? 0 : Math.max(0, now - previous)
    previous = now
    const wait = draw(now, Math.min(120, frameMs), frameMs)
    if (!available()) return
    if (wait === 0) refresh()
    else {
      lastRaf = null
      previous = null
      due = 0
      if (wait > 0) timer = setTimeout(refresh, Math.ceil(wait))
    }
  }
  function tick(now) {
    frame = 0
    if (!available()) return
    // Medir entre callbacks, inclusive os pulados. A diferença entre desenhos
    // seria de ~33 ms também numa tela de 120 Hz limitada a 30 fps.
    const nativeMs = lastRaf === null ? 0 : now - lastRaf
    lastRaf = now
    if (nativeMs >= interval * 0.9 && nativeMs <= interval * 1.1) due = now
    if (previous !== null && now + 0.5 < due) { refresh(); return }
    // Preserva a grade de amostragem também em monitores de 90/144 Hz.
    if (!due || now - due >= interval) due = now
    due += interval
    paint(now)
  }
  function paintNow() {
    if (!available()) return
    stop()
    const now = performance.now()
    due = now + interval
    paint(now)
  }
  function visibility() {
    stop()
    if (available()) refresh()
    else onSuspend?.()
  }
  function hide() { parked = true; visibility() }
  function show() { parked = false; visibility() }
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
    if (visible === entry.isIntersecting) return
    visible = entry.isIntersecting
    visibility()
  })
  observer?.observe(element)
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', show)
  function dispose() {
    closed = true
    stop()
    observer?.disconnect()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', show)
  }
  return { refresh, paintNow, dispose }
}
