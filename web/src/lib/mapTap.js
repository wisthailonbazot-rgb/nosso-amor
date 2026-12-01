// A tela pode colocar outro botão debaixo do dedo entre o pointerup e o click
// de compatibilidade do navegador. Só o primeiro contato pertence ao mapa.
export function consumeMapTap(event) {
  if (event.type !== 'pointerup' || event.button !== 0) return
  const x = event.clientX, y = event.clientY
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  const timeout = window.setTimeout(clear, 700)

  function clear() {
    window.clearTimeout(timeout)
    listeners.abort()
  }
  function consume(click) {
    if (!click.detail || Math.hypot(click.clientX - x, click.clientY - y) > 12) return
    click.preventDefault()
    click.stopImmediatePropagation()
    clear()
  }
  window.addEventListener('click', consume, options)
  window.addEventListener('pointerdown', clear, options)
  window.addEventListener('keydown', clear, options)
  window.addEventListener('pagehide', clear, options)
}
