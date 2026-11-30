import { Group, Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { tailoredSeat } from './furniture/tailoring.js'
import { FURNITURE_SIZES } from '../render/furnitureSizes.js'

const wallHeight = { frame: 1.12, frame_couple: 1.1, mirror: .75, clock: 1.52 }
const vertical = new Vector3(0, 1, 0)

/**
 * Asset geometry is baked in catalog cells, centered in X/Z with its feet at y=0.
 * dir=0 faces +Z. Dimensions supplied by the house already include the turn.
 * Release an instance before dropping it. Dispose the library when leaving the world.
 */
export function createFurnitureLibrary({ assetBase = (import.meta.env?.BASE_URL || '/') + 'modelos/moveis/', cancellable = false } = {}) {
  const loader = new GLTFLoader()
  const sources = new Map()
  const transfers = new Map()
  const materials = new Map()
  const tailored = new Map()
  const geometries = new Set()
  const instances = new WeakSet()
  let disposed = false

  function disposeMaterial(material) {
    for (const texture of [material.map, material.normalMap]) {
      if (!texture) continue
      texture.dispose()
      texture.source.data?.close?.()
    }
    material.dispose()
  }

  function cancel(shape) {
    const transfer = transfers.get(shape)
    if (!transfer) return
    transfers.delete(shape)
    sources.delete(shape)
    transfer.abort()
  }

  function load(shape, priority) {
    if (sources.has(shape)) return sources.get(shape)
    const base = String(assetBase).replace(/\/?$/, '/')
    const url = base + shape + '.glb'
    // FileLoader shares requests globally, including with the showroom. The lot
    // owns its cancellable fetch so leaving it cannot abort another viewer.
    const transfer = cancellable ? new AbortController() : null
    if (transfer) transfers.set(shape, transfer)
    const request = transfer ? fetch(url, { signal: transfer.signal, priority })
      .then(async response => {
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error('Modelo ' + shape + ' · HTTP ' + response.status)
        }
        return response.arrayBuffer()
      }).then(bytes => {
        if (transfer.signal.aborted) throw transfer.signal.reason
        return loader.parseAsync(bytes, base)
      }) : loader.loadAsync(url)
    const promise = request
      .then(({ scene, parser }) => {
        const unique = new Set()
        scene.traverse(node => {
          if (!node.isMesh) return
          const original = node.material
          unique.add(original)
          if (disposed || transfer?.signal.aborted) {
            node.geometry.dispose()
            return
          }
          // The baker stores the palette on vertices and uses one invariant PBR
          // definition per named finish across the entire furniture collection.
          if (!materials.has(original.name)) materials.set(original.name, original)
          node.material = materials.get(original.name)
          const cap = parser.json.asset.extras.armrestCap
          if (cap && original.name === 'upholstery') {
            if (!tailored.has(shape)) tailored.set(shape, tailoredSeat(node.material, shape, cap))
            node.material = tailored.get(shape)
          }
          geometries.add(node.geometry)
          node.castShadow = !node.material.transparent
          node.receiveShadow = true
        })
        for (const material of unique) {
          if (materials.get(material.name) !== material) disposeMaterial(material)
        }
        if (disposed) throw new Error('Biblioteca de móveis encerrada')
        if (transfer?.signal.aborted) throw transfer.signal.reason
        return { scene, depth: parser.json.asset.extras.depth }
      })
      .catch(error => {
        if (sources.get(shape) === promise) sources.delete(shape)
        throw error
      }).finally(() => {
        if (transfers.get(shape) === transfer) transfers.delete(shape)
      })
    sources.set(shape, promise)
    return promise
  }

  function release(root) {
    if (!instances.delete(root)) return
    root.removeFromParent()
    root.clear()
  }

  async function create({ shape, w, d, dir = 0 }, priority = 'auto') {
    if (disposed) throw new Error('Biblioteca de móveis encerrada')
    if (!Object.hasOwn(FURNITURE_SIZES, shape)) throw new RangeError('Móvel desconhecido: ' + shape)
    const [width, depth] = FURNITURE_SIZES[shape]
    const turn = ((Math.trunc(dir) % 4) + 4) % 4
    const odd = turn % 2 === 1
    const localWidth = (odd ? d : w) ?? width
    const localDepth = (odd ? w : d) ?? depth
    if (![localWidth, localDepth].every(n => Number.isFinite(n) && n > 0) || !Number.isFinite(turn)) {
      throw new RangeError('Dimensões ou direção inválidas para ' + shape)
    }
    const source = await load(shape, priority)
    if (disposed) throw new Error('Biblioteca de móveis encerrada')
    const root = new Group()
    root.name = shape
    const model = source.scene.clone(true)
    const rotation = new Quaternion().setFromAxisAngle(vertical, -turn * Math.PI / 2)
    model.quaternion.copy(rotation)
    model.scale.set(localWidth / width, 1, localDepth / depth)
    root.add(model)
    if (Object.hasOwn(wallHeight, shape)) {
      const gap = Math.max(0, localDepth - source.depth * model.scale.z) / 2
      root.userData.wallMount = new Vector3(0, wallHeight[shape], -gap + .008).applyQuaternion(rotation)
    }
    instances.add(root)
    return root
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (const shape of transfers.keys()) cancel(shape)
    for (const geometry of geometries) geometry.dispose()
    for (const material of tailored.values()) material.dispose()
    tailored.clear()
    for (const material of materials.values()) disposeMaterial(material)
    geometries.clear()
    materials.clear()
    sources.clear()
  }

  return { create, release, cancel, dispose }
}
