import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { ondeEsta, visivel } from '../render/cozinha'
import { createKitchenArt } from './kitchenArt.js'

const workDurations = { picando: 'picar', cozinhando: 'cozinhar', queimando: 'queimar', lavando: 'lavar' }
const clamp = THREE.MathUtils.clamp

// Keep the highlighted workstation's label closest to its countertop. Move the
// other small nameplates only when the camera or their visibility has changed.
function placeLabels(stations, camera, width, height) {
  const labels = []
  for (const entry of stations.values()) {
    const el = entry.label
    if (!el || el.hidden) continue
    const p = entry.point.clone().project(camera)
    labels.push({ el, x: (.5 + p.x / 2) * width, y: (.5 - p.y / 2) * height,
      w: el.offsetWidth, h: el.offsetHeight, guide: !!el.dataset.guide })
  }
  labels.sort((a,b) => Number(b.guide) - Number(a.guide) || a.y - b.y)
  const placed = []
  for (const item of labels) {
    const { el, w, h } = item
    const x = clamp(item.x, w/2 + 3, width - w/2 - 3)
    const target = clamp(item.y, h/2 + 3, height - h/2 - 3)
    let y = target
    for (let i = 0; i <= placed.length * 2; i++) {
      const step = Math.ceil(i/2) * (h + 2) * (i % 2 ? -1 : 1)
      y = clamp(target + step, h/2 + 3, height - h/2 - 3)
      if (placed.every(other => Math.abs(x - other.x) >= (w + other.w)/2 + 2 ||
        Math.abs(y - other.y) >= (h + other.h)/2 + 1)) break
    }
    el.style.left = Math.round(x) + 'px'
    el.style.top = Math.round(y) + 'px'
    el.style.visibility = 'visible'
    placed.push({ x, y, w, h })
  }
}

export function createKitchenScene(host, getProps, failed) {
  const { vista } = getProps()
  const width = vista.largura, depth = vista.altura
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Cozinha em 3D. Arraste para girar, aproxime com dois dedos e toque para cozinhar.')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#eee3d1')
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.18
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const sky = new THREE.HemisphereLight(0xfff5df, 0xc4af96, 2.0)
  const sun = new THREE.DirectionalLight(0xffebc7, 3.0)
  sun.position.set(width - 1, 12, 8)
  sun.target.position.set((width - 1)/2, 0, (depth - 1)/2)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024,1024)
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 6, bottom: -6, near: .5, far: 28 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -.0004
  sun.shadow.normalBias = .014
  scene.add(sky, sun, sun.target)

  const camera = new THREE.OrthographicCamera(-5,5,4,-4,.1,60)
  const controls = new OrbitControls(camera, host)
  controls.enablePan = false
  controls.enableDamping = false
  controls.rotateSpeed = .72
  controls.minPolarAngle = Math.PI * .10
  controls.maxPolarAngle = Math.PI * .34
  controls.minZoom = .82
  controls.maxZoom = 2.1
  controls.target.set((width-1)/2, .44, (depth-1)/2)
  const baseOffset = new THREE.Vector3(4, 8.6, 9.2)
  camera.position.copy(controls.target).add(baseOffset)
  controls.update()

  const art = createKitchenArt()
  const room = art.room(width,depth)
  scene.add(room)
  const stations = new Map(), chefs = new Map(), targets = []
  const pins = new Map(Array.from(host.querySelectorAll('[data-station]'), e => [Number(e.dataset.station), e]))
  for (const station of vista.estacoes) {
    const model = art.station(station)
    model.position.set(station.col, 0, station.row)
    model.userData.stationId = station.id
    scene.add(model)
    targets.push(model)
    stations.set(station.id, { model, label:pins.get(station.id), point:new THREE.Vector3(
      station.col, model.userData.labelHeight ?? 1.1, station.row) })
  }
  const marker = new THREE.Mesh(
    new THREE.RingGeometry(.46,.52,40).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:0xc7eb75, side:THREE.DoubleSide, depthWrite:false})
  )
  marker.visible=false
  scene.add(marker)
  const puff = document.createElement('canvas')
  puff.width = puff.height = 48
  const brush = puff.getContext('2d')
  const gradient = brush.createRadialGradient(24,24,0,24,24,24)
  gradient.addColorStop(0,'rgba(255,255,255,.83)')
  gradient.addColorStop(.42,'rgba(255,255,255,.46)')
  gradient.addColorStop(1,'rgba(255,255,255,0)')
  brush.fillStyle = gradient
  brush.fillRect(0,0,48,48)
  const vaporMap = new THREE.CanvasTexture(puff)
  const steam = new THREE.SpriteMaterial({map:vaporMap,color:0xfffbef,transparent:true,depthWrite:false})
  const smoke = new THREE.SpriteMaterial({map:vaporMap,color:0x786c5d,transparent:true,depthWrite:false})
  for (const s of vista.estacoes.filter(s => s.tipo === 'panela')) {
    const entry = stations.get(s.id)
    entry.vapor = Array.from({length:3}, () => {
      const sprite = new THREE.Sprite(steam)
      scene.add(sprite)
      return sprite
    })
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
  let px = 0, py = 0, labelsDirty = true, disposed = false, visible = true
  let frame = 0, lastFrame = -Infinity, lastVista = null

  function requestDraw() {
    if (!frame && !disposed && !document.hidden && visible) frame = requestAnimationFrame(draw)
  }
  function refreshLabels() { labelsDirty = true; requestDraw() }
  function resize() {
    px = Math.max(1,host.clientWidth)
    py = Math.max(1,host.clientHeight)
    const aspect = px / py
    const horizontal = Math.hypot(width + .9,depth + .8)
    const above = (horizontal * .74 + 2.2)/2
    const half = Math.max(above, horizontal / (2*aspect))
    camera.left = -half*aspect
    camera.right = half*aspect
    camera.top = half
    camera.bottom = -half
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(1050000 / (px*py))))
    renderer.setSize(px,py,false)
    refreshLabels()
  }
  function cameraChange() {
    room.userData.setView?.(camera.position)
    refreshLabels()
  }
  function rotate(direction) {
    const offset = camera.position.clone().sub(controls.target)
    offset.applyAxisAngle(THREE.Object3D.DEFAULT_UP, direction*Math.PI/4)
    camera.position.copy(controls.target).add(offset)
    controls.update()
  }
  function reset() {
    camera.zoom = 1
    camera.updateProjectionMatrix()
    camera.position.copy(controls.target).add(baseOffset)
    controls.update()
    cameraChange()
  }

  function updateFood(entry, parent, item, height) {
    if (entry.lastItem === item) return
    entry.lastItem = item
    const key = item ? JSON.stringify(item) : ''
    if (key === entry.foodKey) return
    entry.foodKey = key
    if (entry.food) { entry.food.removeFromParent(); art.release?.(entry.food); entry.food = null }
    if (item) {
      entry.food = art.food(item)
      entry.food.position.y += height
      parent.add(entry.food)
    }
  }

  function updateScene(now, t) {
    const { vista: v, ajuda } = getProps()
    let animated = false
    if (v !== lastVista) { labelsDirty = true; lastVista = v }
    const guide = ajuda && v.dica?.estacao != null ? stations.get(v.dica.estacao) : null
    marker.visible = !!guide
    if (guide) {
      marker.position.copy(guide.model.position)
      marker.position.y = .035
    }
    for (const s of v.estacoes) {
      const entry = stations.get(s.id)
      if (!entry) continue
      if (s.fim_ms > now || s.item_ms > now) animated = true
      const item = visivel(s, 'item', now)
      updateFood(entry, entry.model, item, entry.model.userData.foodHeight ?? .85)
      if (entry.vapor) {
        entry.vapor.forEach((sprite,i) => {
          sprite.visible = Boolean(item && (s.fase === 'cozinhando' || s.fase === 'queimando' || item.estado === 'queimado'))
          if (!sprite.visible) return
          if (!reduced.matches) animated = true
          const phase = ((reduced.matches ? .2 : t*.63) + i/3) % 1
          sprite.material = item.estado === 'queimado' ? smoke : steam
          sprite.position.set(s.col + .11*Math.sin(phase*5+i), 1.12+phase*.60, s.row+.05*Math.cos(i))
          sprite.scale.set(.12+phase*.22,.20+phase*.28,1)
        })
      }
      const count = s.tipo === 'pratos' ? v.pratos_limpos : s.sujos
      if (count != null && count !== entry.plates) { entry.model.userData.setPlates?.(count); entry.plates=count }
      const duration = v.tempos?.[workDurations[s.fase]]
      if (s.fase && s.fim_ms != null && duration && entry.label) {
        const progress = clamp(1-(s.fim_ms-now)/duration,0,1)
        entry.label.dataset.phase = s.fase
        entry.label.lastElementChild.firstElementChild.style.transform = 'scaleX('+progress.toFixed(2)+')'
      }
    }
    const actors = Object.entries(v.cozinheiros).map(([side,c]) => ({side,c,pos:ondeEsta(c,now)}))
    const sharing = actors.length === 2 && Math.hypot(actors[0].pos.col-actors[1].pos.col, actors[0].pos.row-actors[1].pos.row)<.65
    for (const {side,c,pos} of actors) {
      let entry = chefs.get(side)
      if (!entry) {
        entry = {model:art.chef(side)}
        scene.add(entry.model)
        chefs.set(side,entry)
      }
      const model = entry.model
      if (pos.andando || c.ocupado_ate_ms > now || c.mao_ms > now) animated = true
      const shift = sharing ? (side === 'p1' ? -.18 : .18) : 0
      model.position.set(pos.col+shift,0,pos.row-shift)
      const target=v.estacoes.find(s => s.id === c.estacao_alvo)
      let dx=0, dz=0
      if (pos.andando) { dx=pos.dc ?? (c.col-c.de_col); dz=pos.dr ?? (c.row-c.de_row) }
      else if(target){ dx=target.col-c.col; dz=target.row-c.row }
      if(dx || dz) model.rotation.y=Math.atan2(dx,dz)
      model.userData.animate?.(t*8.5,pos.andando, c.ocupado_ate_ms > now && !pos.andando,reduced.matches,t)
      updateFood(entry,model.userData.hand || model,visivel(c,'mao',now),model.userData.hand ? 0 : .8)
    }
    return animated
  }

  function draw(timestamp) {
    frame=0
    if (disposed || document.hidden || !visible) return
    if (timestamp-lastFrame < 1000/30-.7) { requestDraw(); return }
    lastFrame=timestamp
    const animated=updateScene(getProps().agoraServidor(), timestamp/1000)
    if (labelsDirty) { camera.updateMatrixWorld(); placeLabels(stations,camera,px,py); labelsDirty=false }
    renderer.render(scene,camera)
    if (animated) requestDraw()
  }
  function resume() {
    cancelAnimationFrame(frame)
    frame=0
    requestDraw()
  }
  const resizeObserver=new ResizeObserver(resize)
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;resume()})
  const pointers=new Set()
  let tap=null
  function down(e) {
    if (e.button !== 0) return
    pointers.add(e.pointerId)
    tap=pointers.size === 1 ? {id:e.pointerId,x:e.clientX,y:e.clientY,label:e.target.closest('[data-station]')} : null
  }
  function move(e) {
    if (tap?.id===e.pointerId && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>5) tap=null
  }
  function end(e) {
    const start=tap
    pointers.delete(e.pointerId)
    tap=null
    if(e.type!=='pointerup' || start?.id!==e.pointerId || Math.hypot(e.clientX-start.x,e.clientY-start.y)>5) return
    let id=start.label ? Number(start.label.dataset.station) : undefined
    if (id == null) {
      const bounds=canvas.getBoundingClientRect()
      ndc.set((e.clientX-bounds.left)/bounds.width*2-1,1-(e.clientY-bounds.top)/bounds.height*2)
      ray.setFromCamera(ndc,camera)
      let obj=ray.intersectObjects(targets,true)[0]?.object
      while(obj && obj.userData.stationId==null) obj=obj.parent
      id=obj?.userData.stationId
    }
    if (id != null) getProps().aoEstacao(id)
  }
  function key(e) {
    if(e.key==='ArrowLeft' || e.key==='ArrowRight') { e.preventDefault();rotate(e.key==='ArrowRight' ? 1 : -1) }
    if(e.key==='Home') { e.preventDefault();reset() }
  }
  function lost(e) { e.preventDefault(); failed() }
  host.prepend(canvas)
  for (const [type,listener] of [['pointerdown',down],['pointermove',move],['pointerup',end],['pointercancel',end]]) host.addEventListener(type,listener,true)
  controls.addEventListener('change',cameraChange)
  canvas.addEventListener('webglcontextlost',lost)
  canvas.addEventListener('keydown',key)
  document.addEventListener('visibilitychange',resume)
  resizeObserver.observe(host)
  observer.observe(host)
  resize()
  cameraChange()
  resume()
  return {rotate,reset,refreshLabels,dispose() {
    disposed=true
    cancelAnimationFrame(frame)
    observer.disconnect()
    resizeObserver.disconnect()
    document.removeEventListener('visibilitychange',resume)
    for (const [type,listener] of [['pointerdown',down],['pointermove',move],['pointerup',end],['pointercancel',end]]) host.removeEventListener(type,listener,true)
    canvas.removeEventListener('webglcontextlost',lost)
    canvas.removeEventListener('keydown',key)
    controls.dispose()
    art.dispose()
    marker.geometry.dispose()
    marker.material.dispose()
    steam.dispose()
    smoke.dispose()
    vaporMap.dispose()
    sun.shadow.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }}
}
