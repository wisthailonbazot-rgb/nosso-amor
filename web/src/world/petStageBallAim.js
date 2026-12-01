// Ponteiro primário apenas. Cancelar um gesto nunca conta como arremesso.
export function bindBallAim(canvas,getGame,floorAt,repaint) {
  let drag=null
  function down(e) {
    const game=getGame()
    if(drag || !game || !e.isPrimary || e.button!==0) return
    e.stopImmediatePropagation()
    if(game.paused || game.locked || game.phase!=='ready' || game.returns>=3) return
    const target=floorAt(e.clientX,e.clientY)
    if(!target) return
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:performance.now(),game}
    game.aim=target
    try { canvas.setPointerCapture?.(e.pointerId) } catch { /* ponteiro já solto */ }
    repaint()
  }
  function cancel() {
    if(!drag) return
    const {game,id}=drag
    drag=null
    game.aim=null
    if(canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id)
  }
  function valid() {
    return drag.game===getGame() && drag.game.aim && !drag.game.paused && !drag.game.locked && drag.game.phase==='ready'
  }
  function move(e) {
    if(!drag || drag.id!==e.pointerId) return
    e.stopImmediatePropagation()
    if(!valid()) {cancel();repaint();return}
    drag.game.aim=floorAt(e.clientX,e.clientY) || drag.game.aim
    repaint()
  }
  function end(e) {
    if(!drag || drag.id!==e.pointerId) return
    e.stopImmediatePropagation()
    if(e.type!=='pointerup' || !valid()) {cancel();repaint();return}
    const {game,start,x,y}=drag
    const target=floorAt(e.clientX,e.clientY) || game.aim
    drag=null
    game.aim=null
    if(target) {
      const distance=Math.hypot(e.clientX-x,e.clientY-y)
      const speed=distance/Math.max(60,performance.now()-start)
      const power=distance<10?0.1:Math.min(1,speed*0.5+distance/canvas.clientHeight)
      game.launch(target,power,window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    }
    repaint()
  }
  const listeners=[['pointerdown',down],['pointermove',move],['pointerup',end],['pointercancel',end],['lostpointercapture',end]]
  listeners.forEach(([event,fn])=>canvas.addEventListener(event,fn,true))
  function visibility() {if(document.hidden) cancel()}
  document.addEventListener('visibilitychange',visibility)
  window.addEventListener('pagehide',cancel)
  return ()=>{
    document.removeEventListener('visibilitychange',visibility)
    window.removeEventListener('pagehide',cancel)
    cancel()
    listeners.forEach(([event,fn])=>canvas.removeEventListener(event,fn,true))
  }
}
