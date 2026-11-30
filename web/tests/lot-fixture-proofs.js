import * as T from 'three'
import { createFurnitureLibrary } from '../src/world/furniture3d.js'
import { createLotLighting } from '../src/world/lotLighting.js'
import { createFixtureEffects } from '../src/world/lotFixtureEffects.js'

const check = (condition, label) => { if (!condition) throw new Error(label) }
const near = (a, b) => Math.abs(a - b) < .0001
const same = (a, b) => a.distanceTo(b) < .0001
const world = mesh => mesh.getWorldPosition(new T.Vector3())
const shapes = ['lamp', 'candles', 'record_player', 'speaker', 'fountain']
const names = ['lamp_ceramic', 'candles_glow', 'record_player_matte', 'speaker_enamel', 'fountain_water']
const flags = { lights: true, water: true, music: true }

export async function createProof(canvas) {
  const scene = new T.Scene(), library = createFurnitureLibrary(), lighting = createLotLighting(scene)
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(1152, 480)
  renderer.toneMapping = T.ACESFilmicToneMapping
  const camera = new T.OrthographicCamera(-4.1, 4.1, 1.7083, -1.7083, .01, 150)
  lighting.setPeriod('noite')
  const floor = new T.Mesh(new T.PlaneGeometry(100, 100), new T.MeshStandardMaterial({ color: 0xa6977f }))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -.002
  scene.add(floor)
  const rooms = [], assets = [], settings = {}
  const fx = createFixtureEffects(scene)
  for (let q = 0; q < 4; q++) {
    const room = { code: 'sala' + q, x: -3, y: q * 10, items: [] }
    rooms.push(room)
    for (const [i, shape] of shapes.entries()) {
      const width = shape === 'fountain' ? 2 : 1
      const d = width * (q % 2 ? 1.12 : .93), w = width * (q % 2 ? .93 : 1.12)
      const item = { id: i, shape, col: [0, 1.05, 2.15, 3.38, 4.55][i], row: 0, w, d, dir: q }
      room.items.push(item)
      const root = await library.create(item)
      root.userData.lotHit = { kind: 'item', room, item }
      root.position.set(room.x + item.col + w / 2, 0, room.y + d / 2)
      const node = root.getObjectByName(names[i])
      assets.push({ root, room, item, node, geometry: node.geometry, material: node.material })
    }
    settings[room.code] = flags
  }
  const draw = () => renderer.render(scene, camera)
  function frame(q = 0) {
    const target = new T.Vector3(.5, .56, 10 * q + .62)
    camera.position.copy(target).add(new T.Vector3(1.3, 4.7, 8))
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    draw()
  }
  // Three uploads its renderer-wide BRDF lookup table on the first PBR draw.
  frame(0)
  const rendererTextures = renderer.info.memory.textures
  for (const a of assets) scene.add(a.root)
  // Warm every original on the GPU before measuring cleanup.
  for (let q = 0; q < 4; q++) frame(q)
  frame(0)
  const memory = () => ({ ...renderer.info.memory })
  const baseline = memory(), originalCalls = renderer.info.render.calls
  for (const a of assets) a.root.removeFromParent()
  fx.setState(rooms, {})
  fx.update(0, false, 'sala0')
  for (const a of assets) scene.add(a.root)
  fx.update(.51, false, 'sala0')

  function verify() {
    for (const a of assets) {
      const { root, node, geometry, item } = a
      if (item.shape === 'candles') check(!node.visible, 'chamas desligadas')
      if (item.shape === 'fountain') {
        const indices = node.geometry.index.array, pos = node.geometry.attributes.position
        check(indices.length > 400 && indices.length < geometry.index.count / 3, 'somente as bacias')
        for (const i of indices) check([.191, .231, .9275, .9445].some(h => near(pos.getY(i), h)), 'jato desligado')
      }
      if (item.shape === 'record_player') check(!root.getObjectByName('fixture-platter').visible, 'vitrola parada')
    }
    fx.setState(rooms, settings)
    fx.update(1, false, 'sala0')
    fx.update(1.12, false, 'sala0')
    for (const a of assets) {
      const { root, room, node, material, geometry, item } = a
      const at = (x, y, z) => {
        const v = new T.Vector3(x * 1.12, y, z * .93)
        v.applyAxisAngle(new T.Vector3(0, 1, 0), -item.dir * Math.PI / 2)
        return v.add(new T.Vector3(room.x + item.col + item.w / 2, 0, room.y + item.row + item.d / 2))
      }
      if (item.shape === 'lamp' || item.shape === 'candles') {
        const halo = root.getObjectByName('fixture-light')
        const centers = item.shape === 'lamp' ? [[0, 1.46, 0]] :
          [[-.131, .52, -.05], [.099, .35, .074], [.129, .43, -.123]]
        centers.forEach((p, i) => check(same(world(halo.children[i]), at(...p)), 'pavio/cúpula dir ' + item.dir))
        check(node.visible && node.material !== material, 'acabamento local aceso')
      }
      if (item.shape === 'record_player') {
        const rotor = root.getObjectByName('fixture-platter')
        check(same(world(rotor), at(-.09, 0, 0)), 'eixo sob o disco')
        check(near(rotor.rotation.y, -.12 * Math.PI * 2 * 5 / 9), '33 e 1/3 rpm')
        check(rotor.children[0].geometry.index.count + node.geometry.index.count === geometry.index.count, 'disco e peças fixas')
        const verts = rotor.children[0].geometry, pos = verts.attributes.position
        check(verts.index.count > 600, 'vinil real e sulcos')
        for (const i of verts.index.array) check(Math.hypot(pos.getX(i) + .09, pos.getZ(i)) <= .2901, 'braço e pés fixos')
      }
      if (item.shape === 'speaker') {
        const src = geometry.attributes.position, pos = node.geometry.attributes.position
        let moved = 0
        for (let i = 0; i < src.count; i++) {
          if (near(src.getZ(i), .094)) {
            check(pos.getZ(i) > src.getZ(i), 'excursão do cone')
            const vertex = node.localToWorld(new T.Vector3().fromBufferAttribute(pos, i))
            check(same(vertex, at(pos.getX(i), pos.getY(i), pos.getZ(i))), 'direção do cone')
            moved++
          } else check(pos.getZ(i) === src.getZ(i), 'caixa fixa')
        }
        check(moved === 96, 'dois cones do GLB')
      }
      if (item.shape === 'fountain') {
        check(node.geometry === geometry, 'jatos originais ligados')
        const rings = root.getObjectByName('impact-rings'), m = new T.Matrix4()
        for (let i = 0; i < 12; i++) {
          rings.getMatrixAt(i, m)
          const p = rings.localToWorld(new T.Vector3().setFromMatrixPosition(m))
          const angle = Math.floor(i / 2) * Math.PI / 3, r = i % 2 ? .51 : .32
          check(same(p, at(r * Math.cos(angle), i % 2 ? .233 : .947, r * Math.sin(angle))), 'queda e onda')
        }
      }
    }
    for (const room of rooms) {
      fx.update(1.21, true, room.code)
      const lights = scene.children.filter(n => n.isPointLight)
      check(lights.length === 2 && lights.every(n => !n.castShadow && n.visible), 'duas luzes sem sombras')
      const anchors = assets.filter(a => a.room === room && ['candles', 'lamp'].includes(a.item.shape))
        .map(a => world(a.root.getObjectByName('fixture-light').children[0]))
      check(lights.every(l => anchors.some(p => same(world(l), p))), 'prioridade do cômodo')
    }
    const rings = assets[4].root.getObjectByName('impact-rings'), rotor = assets[2].root.getObjectByName('fixture-platter')
    const version = rings.instanceMatrix.version, yaw = rotor.rotation.y
    fx.update(10, true, 'sala0')
    check(rings.instanceMatrix.version === version && yaw === rotor.rotation.y, 'movimento reduzido')
    const lamp = assets[0].node
    const nightGlow = lamp.material.emissiveIntensity
    lighting.setPeriod('tarde')
    fx.update(11, true, 'sala0')
    check(lamp.material.emissiveIntensity < nightGlow, 'brilho moderado durante o dia')
    lighting.setPeriod('noite')
    fx.setState(rooms, { sala0: flags })
    fx.update(12, false, 'sala0')
    check(!assets[6].node.visible && assets[1].node.visible, 'interruptores independentes')
    frame()
    return { originalCalls, enabledCalls: renderer.info.render.calls, baseline }
  }

  function show(on) {
    fx.setState(rooms, on ? { sala0: flags } : {})
    fx.update(13, false, 'sala0')
    frame()
  }

  async function cleanup() {
    const before = assets[1], old = before.root
    library.release(old)
    check(before.node.material === before.material && before.node.visible, 'restauro no release assíncrono')
    before.root = await library.create(before.item)
    before.root.position.copy(old.position)
    before.root.userData.lotHit = old.userData.lotHit
    scene.add(before.root)
    before.node = before.root.getObjectByName('candles_glow')
    fx.update(14, false, 'sala0')
    check(before.root.getObjectByName('fixture-light'), 'reassociação sem setState')
    fx.setState(rooms.slice(0, 3), settings)
    check(!assets[15].root.getObjectByName('fixture-light'), 'cômodo removido')
    fx.dispose()
    fx.dispose()
    for (const { node, material, geometry, root } of assets) {
      check(node.material === material && node.geometry === geometry && node.visible, 'restauro de cada GLB')
      check(!root.getObjectByName('fixture-platter'), 'prato auxiliar descartado')
    }
    frame()
    const restored = memory()
    check(!scene.children.some(n => n.isPointLight), 'sem luz residual')
    for (const a of assets) library.release(a.root)
    library.dispose()
    lighting.dispose()
    floor.geometry.dispose()
    floor.material.dispose()
    floor.removeFromParent()
    draw()
    const final = memory()
    renderer.dispose()
    return { baseline, restored, final, rendererTextures }
  }
  return { verify, show, cleanup }
}
