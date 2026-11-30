import * as THREE from 'three'
import grassUrl from './lotMaterialsAssets/gramado.webp'
import sandUrl from './lotMaterialsAssets/saibro.webp'
import barkUrl from './lotMaterialsAssets/casca.webp'
import { canopyMap, mountainMap, seededRandom } from './petStageTextures.js'

const PERIOD = 8
const TAU = 2 * Math.PI

// A repeating section of the trail. The same metre scale drives its UVs,
// fence posts, pebbles and the incoming obstacles.
export function buildRunnerGarden(scene, kind, refresh) {
  const trail = kind === 'runner'
  const resources = new Set()
  const own = (resource) => {
    resources.add(resource)
    return resource
  }
  const group = new THREE.Group()
  scene.add(group)
  const loader = new THREE.TextureLoader()
  const scan = (url) => {
    const map = own(loader.load(url, refresh))
    map.colorSpace = THREE.SRGBColorSpace
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.anisotropy = 2
    return map
  }
  const grass = scan(grassUrl),
    sand = trail ? scan(sandUrl) : null,
    timber = scan(barkUrl)
  const standard = (props) => own(new THREE.MeshStandardMaterial({ roughness: 0.93, ...props }))
  const matte = standard({}),
    bark = standard({ map: timber })
  const foliage = standard({ map: own(canopyMap()), alphaTest: 0.41, side: THREE.DoubleSide })
  scene.background = own(mountainMap())
  scene.fog = new THREE.Fog(0xc1cfc5, 11.4, 20.5)

  const ground = new THREE.Mesh(
    own(new THREE.PlaneGeometry(38, trail ? 8 : 13)),
    standard({ map: grass, color: 0xe1ddb8 })
  )
  grass.repeat.set(19, trail ? 4 : 6.5)
  ground.rotation.x = -Math.PI / 2
  ground.position.set(0, -0.012, -1)
  ground.receiveShadow = true
  scene.add(ground)

  if (trail) {
    const pos = [],
      uv = [],
      index = []
    for (let step = 0; step <= 144; step++) {
      const x = -12 + step / 6,
        a = (x * TAU) / PERIOD
      const margin = 0.095 * Math.sin(a * 3) + 0.04 * Math.cos(a * 9)
      for (const z of [-1.04 + margin, 0.82 + 0.09 * Math.sin(a * 3 + 0.8)]) {
        pos.push(x, -0.004, z)
        uv.push(x / 1.6, z / 1.6)
      }
      const k = step * 2
      if (step < 144) index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
    }
    const geo = own(new THREE.BufferGeometry())
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geo.setIndex(index)
    geo.computeVertexNormals()
    const track = new THREE.Mesh(geo, standard({ map: sand, color: 0xf1ddba }))
    track.receiveShadow = true
    group.add(track)
  }

  const shapes = {
    stem: own(new THREE.CylinderGeometry(0.39, 0.5, 1, 8)),
    rail: own(new THREE.BoxGeometry()),
    spray: own(new THREE.PlaneGeometry(1, 1)),
    stone: own(new THREE.IcosahedronGeometry(0.5, 0)),
    leaf: own(new THREE.SphereGeometry(0.5, 6, 4)),
    bud: own(new THREE.IcosahedronGeometry(0.5, 1))
  }
  const sets = new Map(),
    transform = new THREE.Object3D()
  const random = seededRandom(338)
  const between = (a, b) => a + (b - a) * random()
  function form(shape, material, x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0) {
    transform.position.set(x, y, z)
    transform.scale.set(w, h, d)
    transform.rotation.set(rx, ry, rz)
    transform.updateMatrix()
    const key = shape + material.id
    if (!sets.has(key)) sets.set(key, { shape, material, forms: [] })
    sets.get(key).forms.push({ matrix: transform.matrix.clone(), color })
  }
  for (let i = 0; i < 2; i++) {
    const x = i * 4.1 + 0.7,
      z = trail ? -3.1 - i * 0.7 : -2.7
    const height = 1.62 + i * 0.36
    form('stem', bark, x, height * 0.46, z, 0.18, height * 0.92, 0.19, '#c0b09a', 0, 0, 0.065)
    for (let j = 0; j < 8; j++) {
      const a = j * 2.4,
        reach = between(0.24, 0.68)
      const dx = Math.cos(a) * reach,
        dz = Math.sin(a) * reach
      form(
        'stem',
        bark,
        x + dx * 0.46,
        height * 0.74,
        z + dz * 0.46,
        0.064,
        0.88,
        0.064,
        '#b7a590',
        dz * 0.86,
        0,
        -dx * 0.86
      )
      for (let k = 0; k < 3; k++)
        form(
          'spray',
          foliage,
          x + dx,
          height + between(-0.2, 0.32),
          z + dz,
          between(0.8, 1.28),
          between(0.92, 1.45),
          1,
          '#d5dda9',
          between(-0.23, 0.28),
          a + k * 0.95,
          dx * 0.3
        )
    }
  }
  // Low split-rail fence beyond the running line and a timber bench in the ball court.
  const fenceZ = trail ? -2.23 : -2.23
  for (let i = 0; i < 5; i++) {
    const x = (i * PERIOD) / 5
    form('stem', bark, x, 0.31, fenceZ, 0.096, 0.62, 0.096, '#c9b99d')
    for (const y of [0.25, 0.47]) form('rail', bark, x + 0.8, y, fenceZ - 0.025, 1.6, 0.06, 0.052, '#d4bfa2')
  }
  if (!trail) {
    for (const x of [0.86, 1.63]) form('rail', matte, x, 0.17, -1.78, 0.095, 0.34, 0.31, '#4c6055')
    for (const z of [-1.9, -1.77, -1.64]) form('rail', bark, 1.25, 0.36, z, 1.14, 0.07, 0.105, '#deb499')
    form('rail', bark, 1.25, 0.6, -1.94, 1.14, 0.21, 0.06, '#deb499', -0.12)
  }
  for (let i = 0; i < 118; i++) {
    const x = between(0, PERIOD),
      z = trail ? (i % 4 ? -between(1.12, 2.95) : between(1.12, 1.56)) : -between(2.08, 3.2)
    const h = between(0.1, 0.31)
    for (let j = 0; j < 4; j++) {
      const a = between(0, TAU)
      form(
        'leaf',
        matte,
        x + Math.cos(a) * h * 0.16,
        h * 0.45,
        z + Math.sin(a) * h * 0.16,
        0.029,
        h,
        0.056,
        ['#728851', '#93a25b', '#647d50'][j % 3],
        Math.sin(a) * 0.64,
        0,
        Math.cos(a) * 0.64
      )
    }
    if (i % 6 === 0)
      for (let j = 0; j < 4; j++)
        form(
          'bud',
          matte,
          x + 0.024 * Math.cos(j * 1.57),
          h * 0.96,
          z + 0.024 * Math.sin(j * 1.57),
          0.047,
          0.022,
          0.048,
          i % 3 ? '#d09970' : '#efd3a6'
        )
  }
  for (let i = 0; i < 55; i++) {
    const x = between(0, PERIOD),
      z = trail ? (i % 2 ? between(0.78, 1.02) : between(-1.2, -0.92)) : -between(1.9, 2.15)
    const size = between(0.022, 0.115)
    form('stone', matte, x, size * 0.18, z, size, size * 0.45, size * 0.73, '#b9ad8b', 0, random() * TAU)
  }
  // A planted border follows the rim of the ball lawn. The low edging
  // stays below the button targets even at the shortest mobile aspect.
  if (!trail) {
    for (let i = 0; i < 75; i++) {
      const a = (i / 75) * TAU
      const x = 1.98 * Math.cos(a),
        z = 2.29 * Math.sin(a) - 0.1
      form(
        'rail',
        matte,
        x,
        0.018,
        z,
        0.148,
        0.045,
        0.075,
        i % 3 ? '#c4b297' : '#bca589',
        0,
        -Math.atan2(2.29 * Math.cos(a), -1.98 * Math.sin(a))
      )
      if (i % 2 || Math.abs(x) < 1.12) continue
      for (let j = 0; j < 8; j++) {
        const angle = j * 2.39996
        form(
          'leaf',
          matte,
          x * 1.055 + 0.067 * Math.cos(angle),
          0.095,
          z * 1.03 + 0.06 * Math.sin(angle),
          0.055,
          between(0.17, 0.31),
          0.083,
          j % 2 ? '#67815b' : '#939a64',
          0.45 * Math.sin(angle),
          0,
          0.5 * Math.cos(angle)
        )
      }
      form('bud', matte, x * 1.04, 0.22, z * 1.03, 0.072, 0.066, 0.072, i % 4 ? '#d59d9a' : '#dec385')
    }
  } else {
    for (let i = 0; i < 17; i++) {
      const x = between(0, PERIOD),
        z = -between(3.1, 4.7),
        w = between(0.36, 1.11)
      for (let k = 0; k < 3; k++)
        form(
          'leaf',
          matte,
          x + 0.17 * Math.sin(k * 2),
          w * 0.12,
          z + 0.12 * Math.cos(k * 2),
          w * 0.72,
          w * (0.32 + 0.08 * k),
          w * 0.65,
          k === 1 ? '#8e9f73' : '#859768'
        )
      for (let k = 0; k < 2; k++)
        form('spray', foliage, x + 0.12 * k, w * 0.53, z, w, w * 0.84, 1, '#bdd6a2', -0.19, 0.6 * k)
    }
  }
  const shift = new THREE.Matrix4(),
    matrix = new THREE.Matrix4(),
    color = new THREE.Color()
  for (const { shape, material, forms } of sets.values()) {
    const copies = trail ? [-1, 0, 1] : [-1, 0]
    const mesh = own(new THREE.InstancedMesh(shapes[shape], material, forms.length * copies.length))
    let n = 0
    for (const tile of copies) {
      shift.makeTranslation(tile * PERIOD, 0, 0)
      for (const item of forms) {
        mesh.setMatrixAt(n, matrix.multiplyMatrices(shift, item.matrix))
        mesh.setColorAt(n++, color.set(item.color))
      }
    }
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return {
    scroll(metres, reduced) {
      if (!trail) return
      const travel = reduced ? 0 : metres
      group.position.x = -(travel % PERIOD)
      grass.offset.x = travel / 2
    },
    dispose() {
      scene.background = null
      group.removeFromParent()
      ground.removeFromParent()
      for (const resource of resources) resource.dispose()
    }
  }
}
