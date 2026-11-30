// Um canal por montagem. Uma desmontagem tardia só encerra o próprio som.
export function createSceneFoley(element) {
  const scope = Symbol('pet-scene')
  const listeners = new AbortController()
  const options = {capture:true, passive:true, signal:listeners.signal}
  let target = null, armed = false, emitted = false, visible = true

  function stop() {
    if (emitted) window.casalSound?.('pet-foley-stop', scope)
    emitted = false
  }
  function suspend() { armed = false; stop() }
  function gesture(event) {
    if (event.isTrusted && visible && !document.hidden) armed = true
  }
  for (const type of ['pointerdown','pointerup','click','keydown']) window.addEventListener(type,gesture,options)
  // Um botão que fica disabled durante o POST também perde foco. Só a saída
  // da janela suspende a cena inteira.
  for (const type of ['blur','pagehide']) window.addEventListener(type,suspend,{signal:listeners.signal})
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) suspend() },options)
  document.addEventListener('freeze',suspend,options)
  const observer = window.IntersectionObserver && new IntersectionObserver(([entry])=>{
    visible = entry.isIntersecting
    if (!visible) suspend()
  })
  observer?.observe(element)

  function setTarget(next) {
    if (next !== target) stop()
    target = next
  }
  function inView() {
    if (!visible || document.hidden || !element.isConnected) return false
    const rect = element.getBoundingClientRect()
    return rect.width>0 && rect.height>0 && rect.bottom>0 && rect.top<innerHeight && rect.right>0 && rect.left<innerWidth
  }
  function canPlay() { return armed && target!=null && inView() }
  function play(species,action) {
    if (!canPlay()) return
    window.casalSound?.('pet-foley', {species,action}, {scope})
    emitted = true
  }
  function dispose() { suspend(); target = null; listeners.abort(); observer?.disconnect() }
  return {setTarget,inView,canPlay,play,stop,dispose}
}
