import {
  CatmullRomCurve3, DataTexture, DynamicDrawUsage, Group, InstancedMesh, LinearFilter,
  Mesh, MeshBasicMaterial, Object3D, RingGeometry, Sphere, SphereGeometry, Sprite, SpriteMaterial, Vector3,
} from 'three'

const tau = 2 * Math.PI
const noop = () => {}

// These are new geometries with independent attributes. Disposing a fixture must
// never release a buffer, finish or map still in use by another furniture clone.
function indexSubset(source, indices) {
  const copy = source.clone()
  copy.setIndex(indices)
  return copy
}

function splitTriangles(source, accepts) {
  const { position } = source.attributes
  const matches = Array.from({ length: position.count }, (_, i) => accepts(position, i))
  const inside = [], outside = []
  const indices = source.index.array
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2]
    const dest = matches[a] && matches[b] && matches[c] ? inside : outside
    dest.push(a, b, c)
  }
  return [inside, outside]
}

export function createHaloResources() {
  const size = 48, pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot((x + .5) / size * 2 - 1, (y + .5) / size * 2 - 1)
    const i = (y * size + x) * 4
    pixels.fill(255, i, i + 3)
    pixels[i + 3] = Math.round(255 * Math.max(0, 1 - r) ** 2.8)
  }
  const texture = new DataTexture(pixels, size, size)
  texture.magFilter = texture.minFilter = LinearFilter
  texture.needsUpdate = true
  // Sprite's default quad is global to Three. Own the uploaded copy so teardown
  // can reclaim its GPU buffers while unrelated sprites keep their geometry.
  const geometry = new Sprite(null).geometry.clone()
  return { texture, geometry }
}

function lightFixture(node, candle, getHalo) {
  const original = node.material, originalVisible = node.visible
  const lit = original.clone()
  // The lit diffuser emits light. Its private material must not inherit the
  // room probe or the exposure of the period in which it was switched on.
  if (lit.envMap?.userData.lotReflection) lit.envMap = null
  lit.emissive.set(candle ? 0xffa031 : 0xffc069)
  const { texture, geometry } = getHalo()
  const haloMat = new SpriteMaterial({
    map: texture, color: candle ? 0xffb854 : 0xffda94, transparent: true, depthWrite: false,
  })
  const mount = new Group()
  mount.name = 'fixture-light'
  const centers = candle ? [[-.131, .52, -.05], [.099, .35, .074], [.129, .43, -.123]] : [[0, 1.46, 0]]
  for (const xyz of centers) {
    const halo = new Sprite(haloMat)
    halo.geometry = geometry
    halo.position.fromArray(xyz)
    halo.scale.setScalar(candle ? .24 : .98)
    halo.raycast = noop
    mount.add(halo)
  }
  node.parent.add(mount)
  return {
    anchor: mount.children[0],
    set(on) {
      node.visible = originalVisible && (!candle || on)
      node.material = on ? lit : original
      mount.visible = on
    },
    frame(time, reduced, night) {
      const shimmer = candle && !reduced ? .04 * Math.sin(time * 7.1) + .025 * Math.sin(time * 11.3) : 0
      lit.emissiveIntensity = (candle ? .88 : night ? .58 : .22) + shimmer
      haloMat.opacity = (night ? .47 : .12) + shimmer
    },
    dispose() {
      node.material = original
      node.visible = originalVisible
      mount.removeFromParent()
      haloMat.dispose()
      lit.dispose()
    },
  }
}

const atHeight = (y, h) => Math.abs(y - h) < .00005
const streamPaths = [
  [[.04, 1.085], [.15, 1.29], [.24, 1.22], [.32, .95]],
  [[.39, .97], [.45, .94], [.48, .77], [.51, .24]],
].map(points => new CatmullRomCurve3(points.map(([r, y]) => new Vector3(r, y, 0))))

function fountain(node) {
  const original = node.geometry
  // The baker merges two pool cylinders and twelve separate tubes into one water mesh.
  const [pools] = splitTriangles(original, (p, i) =>
    [.191, .231, .9275, .9445].some(h => atHeight(p.getY(i), h)))
  const still = indexSubset(original, pools)
  const ring = new RingGeometry(.83, 1, 24).rotateX(-Math.PI / 2)
  const drop = new SphereGeometry(1, 7, 5)
  const water = new MeshBasicMaterial({ color: 0xb3e5dc, transparent: true, opacity: .72, depthWrite: false })
  const rings = new InstancedMesh(ring, water, 12), beads = new InstancedMesh(drop, water, 12)
  const mount = new Group(), stamp = new Object3D(), point = new Vector3()
  mount.name = 'fixture-water'
  rings.name = 'impact-rings'
  beads.name = 'stream-highlights'
  for (const mesh of [rings, beads]) {
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.raycast = noop
    mesh.boundingSphere = new Sphere(new Vector3(0, .74, 0), .95)
    mount.add(mesh)
  }
  node.parent.add(mount)
  let stillFrame = false
  return {
    set(on) {
      node.geometry = on ? original : still
      mount.visible = on
      stillFrame = false
    },
    frame(time, reduced) {
      if (reduced && stillFrame) return
      stillFrame = reduced
      for (let i = 0; i < 12; i++) {
        const tier = i % 2, a = Math.floor(i / 2) * Math.PI / 3
        const phase = ((reduced ? .28 : time * (tier ? 1.6 : 1.25)) + i * .137) % 1
        streamPaths[tier].getPointAt(phase, point)
        const dx = Math.cos(a), dz = Math.sin(a)
        stamp.position.set(point.x * dx, point.y, point.x * dz)
        stamp.scale.set(.016, .023, .016)
        stamp.updateMatrix()
        beads.setMatrixAt(i, stamp.matrix)
        const impact = tier ? .51 : .32
        stamp.position.set(impact * dx, tier ? .233 : .947, impact * dz)
        stamp.scale.setScalar((tier ? .025 : .008) + phase * (tier ? .105 : .016))
        stamp.updateMatrix()
        rings.setMatrixAt(i, stamp.matrix)
      }
      rings.instanceMatrix.needsUpdate = beads.instanceMatrix.needsUpdate = true
    },
    dispose() {
      node.geometry = original
      mount.removeFromParent()
      for (const resource of [still, rings, beads, ring, drop, water]) resource.dispose()
    },
  }
}

function record(matte, label) {
  const original = matte.geometry, labelVisible = label.visible
  const [disc, fixed] = splitTriangles(original, (p, i) =>
    atHeight(p.getY(i), .3145) || atHeight(p.getY(i), .3315) ||
    (original.attributes.color.getX(i) < .02 && (atHeight(p.getY(i), .332) || atHeight(p.getY(i), .333))))
  const vinyl = indexSubset(original, disc), base = indexSubset(original, fixed)
  const rotor = new Group()
  rotor.name = 'fixture-platter'
  rotor.position.x = -.09
  const surface = new Mesh(vinyl, matte.material), paper = new Mesh(label.geometry, label.material)
  surface.position.x = paper.position.x = .09
  // An asymmetric stripe printed on the label makes the rotation readable.
  const stripe = new RingGeometry(.032, .068, 18, 1, .25, 1.82).rotateX(-Math.PI / 2)
  const ink = new MeshBasicMaterial({ color: 0xffdcad })
  const print = new Mesh(stripe, ink)
  print.position.y = .3444
  for (const mesh of [surface, paper, print]) {
    mesh.receiveShadow = true
    rotor.add(mesh)
  }
  matte.parent.add(rotor)
  let last = null
  return {
    set(on) {
      last = null
      rotor.visible = on
      label.visible = labelVisible && !on
      matte.geometry = on ? base : original
    },
    frame(time, reduced) {
      if (last !== null && !reduced) rotor.rotation.y -= Math.max(0, time - last) * tau * (5 / 9)
      last = time
    },
    dispose() {
      matte.geometry = original
      label.visible = labelVisible
      rotor.removeFromParent()
      for (const resource of [vinyl, base, stripe, ink]) resource.dispose()
    },
  }
}

function speaker(node) {
  const original = node.geometry, moving = original.clone()
  const position = moving.attributes.position, source = original.attributes.position
  const inner = []
  // Both cones have a recessed inner ring at z=.094. Leave the surround,
  // cabinet and front baffle fixed while these vertices travel along local +Z.
  for (let i = 0; i < position.count; i++) {
    if (atHeight(position.getZ(i), .094)) inner.push(i)
  }
  let neutral = false
  return {
    set(on) { node.geometry = on ? moving : original; neutral = false },
    frame(time, reduced) {
      if (reduced && neutral) return
      neutral = reduced
      const bass = reduced ? 0 : .010 * Math.sin(tau * 2.1 * time) + .003 * Math.sin(tau * 4.2 * time)
      for (const i of inner) {
        position.setZ(i, source.getZ(i) + bass * (source.getY(i) > 1 ? 1 : .62))
      }
      position.needsUpdate = true
    },
    dispose() { node.geometry = original; moving.dispose() },
  }
}

export const fixtureSwitch = new Map([
  ['lamp', 'lights'], ['candles', 'lights'], ['fountain', 'water'],
  ['record_player', 'music'], ['speaker', 'music'],
])

export function mountFixture(root, shape, getHalo) {
  const part = finish => root.getObjectByName(shape + '_' + finish)
  switch (shape) {
    case 'lamp': return part('ceramic') && lightFixture(part('ceramic'), false, getHalo)
    case 'candles': return part('glow') && lightFixture(part('glow'), true, getHalo)
    case 'fountain': return part('water') && fountain(part('water'))
    case 'record_player': return part('matte') && part('cloth') && record(part('matte'), part('cloth'))
    case 'speaker': return part('enamel') && speaker(part('enamel'))
  }
}
