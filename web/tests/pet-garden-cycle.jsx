import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Vector3 } from 'three'
import PetStage3D from '../src/world/PetStage3D'
import { createBallGame } from '../src/world/petStageBall'

const root = createRoot(document.querySelector('main'))
const pet = { id: 9, name: 'Lua', species: 'gato' }
const events = []
let renders = 0, scene, camera, game = null
let triangles = 0
window.__THREE_DEVTOOLS__.addEventListener('observe', ({ detail }) => {
  if (!detail.isScene) return
  detail.onBeforeRender = (renderer, s, c) => { renders++; scene = s; camera = c }
  detail.onAfterRender = renderer => { triangles = renderer.info.render.triangles }
})
function render() {
  flushSync(() => root.render(<PetStage3D pet={pet} playGame={game}
    onCall={() => { events.push('call'); return false }} onPoke={a => events.push(a)}
    onInspect={() => events.push('inspect')} />))
}
window.garden = {
  triangles: () => triangles,
  events, render, phase: () => game.phase, headAngle: () => scene.getObjectByName('cabeca').rotation.y, frames: () => renders,
  fetch() { game = createBallGame(pet, { onChange: render }); render() },
  pause(value) { game.pause(value) },
  throw() { game.preset(true, true) },
  time: () => game.time,
  head() {
    const pos = scene.getObjectByName('cabeca').getWorldPosition(new Vector3()).project(camera)
    const r = document.querySelector('.pet-garden-gl').getBoundingClientRect()
    return { x: r.left + (1 + pos.x) * r.width / 2, y: r.top + (1 - pos.y) * r.height / 2 }
  },
  close: () => root.unmount()
}
render()
