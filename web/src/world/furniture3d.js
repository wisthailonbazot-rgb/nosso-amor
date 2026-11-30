import { Group, Quaternion, Texture, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { tailoredSeat } from './furniture/tailoring.js'
import { FURNITURE_SIZES } from '../render/furnitureSizes.js'
import { fetchModel } from './modelFetch.js'

const wallHeight = { frame: 1.12, frame_couple: 1.1, mirror: .75, clock: 1.52 }
const vertical = new Vector3(0, 1, 0)

// GLTFLoader normally turns each embedded PNG into an object URL and fetches it
// back. During document replacement WebKit rejects that second, local fetch.
function decodeEmbeddedImage(bytes, type, options, signal) {
  if (signal.aborted) return Promise.reject(signal.reason)
  const decode = () => createImageBitmap(new Blob([bytes], { type }), {
    ...options, colorSpaceConversion: 'none',
  })
  if (typeof requestAnimationFrame === 'undefined') return decode()

  // WebKit can resolve the GLB body as the document is being discarded.
  // Even createImageBitmap(Blob) can open an internal URL at that point.
  return new Promise((resolve, reject) => {
    const cancel = () => {
      cancelAnimationFrame(frame)
      reject(signal.reason)
    }
    const frame = requestAnimationFrame(() => {
      signal.removeEventListener('abort', cancel)
      try { resolve(decode()) } catch (error) { reject(error) }
    })
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function embeddedImages(parser, signal, ownBitmap) {
  return {
    name: 'FurnitureEmbeddedImages',
    loadTexture(index) {
      const source = parser.json.textures[index].source
      const image = parser.json.images?.[source]
      if (image?.bufferView === undefined || !parser.textureLoader.isImageBitmapLoader) return null

      // Seed the parser's decoded source cache. Its normal texture path still
      // applies sampler, UV transforms, color space, cloning and associations.
      const decoded = parser.sourceCache[source] ??= parser.getDependency('bufferView', image.bufferView)
        .then(bytes => decodeEmbeddedImage(bytes, image.mimeType, parser.textureLoader.options, signal))
        .then(bitmap => {
          ownBitmap(bitmap)
          const texture = new Texture(bitmap)
          texture.userData = { ...image.extras, mimeType: image.mimeType }
          texture.needsUpdate = true
          return texture
        })
      // A damaged embedded image must reject this furniture source so the lot
      // can display the local model and retry, even when Three returns null.
      return Promise.all([decoded, parser.loadTexture(index)]).then(([, texture]) => texture)
    },
  }
}

/**
 * Asset geometry is baked in catalog cells, centered in X/Z with its feet at y=0.
 * dir=0 faces +Z. Dimensions supplied by the house already include the turn.
 * Release an instance before dropping it. Dispose the library when leaving the world.
 */
export function createFurnitureLibrary({ assetBase = (import.meta.env?.BASE_URL || '/') + 'modelos/moveis/', cancellable = false } = {}) {
  const sources = new Map()
  const transfers = new Map()
  const materials = new Map()
  const tailored = new Map()
  const geometries = new Set()
  const instances = new WeakSet()
  const lifetime = new AbortController()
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
    const decoding = new Set()
    let parseFailed = false
    const loader = new GLTFLoader().register(parser => embeddedImages(parser, transfer?.signal || lifetime.signal, bitmap => {
      if (disposed || parseFailed || transfer?.signal.aborted) {
        bitmap.close()
        throw transfer?.signal.reason || new Error('Decodificação de móvel encerrada')
      }
      decoding.add(bitmap)
    }))
    const request = transfer ? fetchModel(url, { signal: transfer.signal, priority })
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
        // The parsed scene now owns the images, including during stale-result disposal.
        decoding.clear()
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
        parseFailed = true
        for (const bitmap of decoding) bitmap.close()
        decoding.clear()
        if (sources.get(shape) === promise) sources.delete(shape)
        if (disposed && !transfer) throw new Error('Biblioteca de móveis encerrada')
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
    lifetime.abort()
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
