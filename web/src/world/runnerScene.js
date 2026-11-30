import * as THREE from 'three'
import { createPetModel } from './petModel3d.js'
import { buildRunnerGarden } from './runnerGarden.js'
import { runnerProps } from './runnerProps.js'
import { contactMap } from './petStageTextures.js'

const WIDTH = 6.1,
  UNIT = WIDTH / 320,
  PITCH = 0.245
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

export function createRunnerScene(canvas, kind, pet, refresh) {
  const trail = kind === 'runner'
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
  let model, garden, props, contact, contactGeometry, contactMaterial, sun
  function dispose() {
    model?.dispose()
    garden?.dispose()
    props?.dispose()
    contact?.dispose()
    contactGeometry?.dispose()
    contactMaterial?.dispose()
    sun?.shadow.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
  try {
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-3, 3, 2, -2, 0.05, 36)
    scene.add(new THREE.HemisphereLight(0xf1f2ed, 0xb9a180, 1.88))
    sun = new THREE.DirectionalLight(0xffe4bc, 2.36)
    sun.position.set(-4.8, 7.2, 3.5)
    sun.castShadow = true
    sun.shadow.mapSize.set(512, 512)
    Object.assign(sun.shadow.camera, { left: -4.6, right: 4.6, top: 4.6, bottom: -4.6, near: 0.2, far: 18 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = 0.009
    sun.shadow.bias = -0.00045
    scene.add(sun, sun.target)
    garden = buildRunnerGarden(scene, kind, refresh)
    props = runnerProps()
    model = createPetModel(pet, { detail: 'scene' })
    scene.add(model.root)
    contact = contactMap()
    contactGeometry = new THREE.PlaneGeometry(1, 1)
    contactMaterial = new THREE.MeshBasicMaterial({
      map: contact,
      transparent: true,
      depthWrite: false,
      opacity: 0.59
    })
    const shade = new THREE.Mesh(contactGeometry, contactMaterial)
    shade.rotation.x = -Math.PI / 2
    scene.add(shade)
    const templates = new Map(),
      pool = new Map(),
      active = new Map()
    let ball, arc
    if (!trail) {
      ball = props.toy()
      arc = props.timerArc()
      scene.add(ball, arc)
    }
    const ray = new THREE.Raycaster(),
      screen = new THREE.Vector2()
    const point = new THREE.Vector3()
    function atPixel(x, y, height) {
      screen.set(x * 2 - 1, 1 - y * 2)
      ray.setFromCamera(screen, camera)
      groundPlane.constant = -height
      return ray.ray.intersectPlane(groundPlane, point)
    }
    function syncObstacles(objects, t, reduced) {
      const visible = objects.filter((o) => !o.pego && o.x > -18 && o.x < 345)
      for (const [key, object] of active) {
        if (visible.includes(key)) continue
        object.visible = false
        active.delete(key)
        pool.get(key.tipo).push(object)
      }
      for (const c of visible) {
        let o = active.get(c)
        if (!o) {
          if (!templates.has(c.tipo)) {
            templates.set(c.tipo, props.obstacle(c.tipo))
            pool.set(c.tipo, [])
          }
          o = pool.get(c.tipo).pop() || templates.get(c.tipo).clone()
          if (!o.parent) scene.add(o)
          active.set(c, o)
          o.visible = true
        }
        o.position.x = (c.x - 160) * UNIT
        o.position.y = !reduced && c.tipo === 'abelha' ? 0.025 * Math.sin(t * 10 + c.x * 0.007) : 0
        o.rotation.y = !reduced && ['ossinho', 'petisco'].includes(c.tipo) ? 0.24 * Math.sin(t * 3) : 0
      }
    }
    let lastTime = 0,
      lastScore = 0,
      lastHit = -10,
      lastTarget = null,
      lastChange = -10
    let boxW = 0,
      boxH = 0
    function draw(frame, reduced) {
      const width = canvas.clientWidth,
        height = canvas.clientHeight
      if (!width || !height) return
      if (width !== boxW || height !== boxH) {
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, 1080 / width, 820 / height))
        renderer.setSize(width, height, false)
        boxW = width
        boxH = height
      }
      const t = frame.ms * 0.001
      const dt = Math.max(0, Math.min(0.12, t - lastTime))
      if (t < lastTime) {
        lastHit = -10
        lastChange = -10
        lastScore = 0
        lastTarget = null
      }
      lastTime = t
      let action = 'parado',
        actor = frame.pet
      if (trail) {
        const { state, petX } = frame
        camera.left = -WIDTH / 2
        camera.right = WIDTH / 2
        const fieldHeight = (WIDTH * height) / width
        camera.bottom = -THREE.MathUtils.clamp(fieldHeight * 0.18, 0.48, 1.36)
        camera.top = camera.bottom + fieldHeight
        camera.position.set(0, 10 * Math.sin(PITCH), 10 * Math.cos(PITCH))
        camera.lookAt(0, 0, 0)
        const jump = (-(state?.y || 0) * UNIT) / Math.cos(PITCH)
        const crouch = state?.abaixado > 0 && !state.noAr
        action = crouch ? 'deitar' : state?.noAr ? 'pular' : state?.rodando ? 'correr' : 'parado'
        model.root.position.set((petX - 160) * UNIT, jump, 0)
        const pitch = state?.noAr && !reduced ? THREE.MathUtils.clamp(state.vy / 44, -0.14, 0.14) : 0
        model.root.rotation.set(pitch, 1.39, 0, 'YXZ')
        if (state?.noAr) {
          // The shared jump clip lasts 0.9 s; this ballistic arc lasts 0.5 s.
          // The stride clock already incorporates track speed.
          actor = { ...actor, velocidade: (1.8 * 1.5) / state.vel }
        }
        // Match the authored clearance under the high obstacle. Species
        // keep their own stride and tuck through the shared skeleton.
        const growth = frame.pet.species === 'passaro' ? 1.52 : 1.3
        model.root.scale.setScalar(growth)
        model.root.visible = true
        if (state?.piscando > 29 && !reduced)
          model.root.rotation.z = 0.09 * Math.sin((40 - state.piscando) * 0.32)
        garden.scroll((state?.distancia || 0) * UNIT, reduced)
        syncObstacles(state?.coisas || [], t, reduced)
        shade.position.set(model.root.position.x, 0.006, 0)
        shade.scale.set(0.86 + jump * 0.13, 0.39 + jump * 0.09, 1)
        contactMaterial.opacity = 0.68 / (1 + jump * 1.9)
      } else {
        const span = Math.max(3.2, (3.15 * width) / height)
        camera.left = -span / 2
        camera.right = span / 2
        camera.top = (span * height) / width / 2
        camera.bottom = -camera.top
        camera.position.set(0, 4.6, 6.1)
        camera.lookAt(0, 0, 0)
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld()
        const spot = atPixel(0.29, 0.77, 0)
        model.root.position.copy(spot)
        model.root.scale.setScalar(1.36)
        const r = (span * 16) / width
        const x = frame.left / 100 + frame.buttonWidth / (2 * width)
        const y = frame.top / 100 + frame.buttonHeight / (2 * height)
        if (frame.score > lastScore) lastHit = t
        lastScore = frame.score
        if (frame.target !== lastTarget) {
          lastTarget = frame.target
          lastChange = t
        }
        const reaction = Math.max(0, 1 - (t - lastHit) / 0.38)
        if (!reduced) model.root.position.y += Math.sin((1 - reaction) * Math.PI) * 0.079
        const ballPos = atPixel(x, y, r)
        ball.position.copy(ballPos)
        ball.scale.setScalar(r)
        const arrival = Math.max(0, 1 - (t - lastChange) / 0.23)
        if (!reduced) ball.scale.set(r * (1 + 0.1 * arrival), r * (1 - 0.13 * arrival), r)
        ball.rotation.set(0.22, reduced ? 0.65 : t * 0.72, -0.34)
        const fraction = THREE.MathUtils.clamp((frame.deadline - frame.ms) / frame.interval, 0, 1)
        arc.visible = frame.playing
        arc.position.copy(ball.position)
        arc.quaternion.copy(camera.quaternion)
        arc.scale.setScalar(r)
        arc.geometry.setDrawRange(0, 6 * Math.ceil(56 * fraction))
        arc.material.color.setHex(fraction < 0.25 ? 0xffbd78 : 0xffedba)
        const dx = ball.position.x - model.root.position.x,
          dz = ball.position.z - model.root.position.z
        // Follow the toy in place, then turn briefly toward the owner on a hit.
        const aim = frame.playing ? Math.atan2(dx, dz) * (1 - reaction * 0.76) : 0.52
        const turn = Math.atan2(Math.sin(aim - model.root.rotation.y), Math.cos(aim - model.root.rotation.y))
        model.root.rotation.y += turn * (reduced || !dt ? 1 : 1 - Math.exp(-dt * 11))
        action = reaction > 0 ? 'brincar' : frame.playing ? 'chamar' : 'parado'
        shade.position.set(model.root.position.x, 0.006, model.root.position.z)
        shade.scale.set(0.72, 1.03, 1)
      }
      model.update(actor, action, trail && frame.state?.rodando ? frame.state.distancia / 90 : t, dt, reduced)
      camera.updateProjectionMatrix()
      renderer.render(scene, camera)
    }
    return { draw, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
