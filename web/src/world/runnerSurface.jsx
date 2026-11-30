import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// The simulation owns its clock and input. This surface only samples it.
// There is no RAF while paused, in the background or on another game tab.
export function useRunnerSurface(kind, enabled, running, sample) {
  const canvas = useRef(null)
  const surface = useRef(null)
  const current = useRef({ running, sample })
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    current.current = { running, sample }
    surface.current?.refresh()
  })
  useEffect(() => {
    if (!enabled || !canvas.current) return
    const element = canvas.current
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let world,
      observer,
      closed = false,
      frame = 0,
      previous = -Infinity
    let dirty = true
    function stop() {
      cancelAnimationFrame(frame)
      frame = 0
    }
    function release() {
      if (closed) return
      closed = true
      stop()
      observer?.disconnect()
      surface.current = null
      world?.dispose()
      world = null
      delete element.dataset.render
      setReady(false)
    }
    function refresh() {
      dirty = true
      if (!closed && world && !document.hidden && !frame) frame = requestAnimationFrame(draw)
    }
    function draw(now) {
      frame = 0
      if (closed || document.hidden || !world) return
      try {
        const { running, sample } = current.current
        if (dirty || now - previous >= 32) {
          world.draw(sample(), motion.matches)
          previous = now
          dirty = false
          if (!element.dataset.render) {
            element.dataset.render = '3d'
            setReady(true)
          }
        }
        if (running) frame = requestAnimationFrame(draw)
      } catch {
        release()
      }
    }
    function visibility() {
      if (document.hidden) stop()
      else refresh()
    }
    function lost(event) {
      event.preventDefault()
      release()
    }
    element.addEventListener('webglcontextlost', lost)
    document.addEventListener('visibilitychange', visibility)
    motion.addEventListener('change', refresh)
    import('./runnerScene.js')
      .then(({ createRunnerScene }) => {
        if (closed) return
        world = createRunnerScene(element, kind, current.current.sample().pet, refresh)
        surface.current = { refresh }
        observer = new ResizeObserver(refresh)
        observer.observe(element)
        refresh()
      })
      .catch(() => {
        if (!closed) release()
      })
    return () => {
      element.removeEventListener('webglcontextlost', lost)
      document.removeEventListener('visibilitychange', visibility)
      motion.removeEventListener('change', refresh)
      release()
    }
  }, [kind, enabled])
  return { canvas, ready }
}

export const surfaceStyle = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  pointerEvents: 'none',
  display: 'block',
  imageRendering: 'auto'
}
