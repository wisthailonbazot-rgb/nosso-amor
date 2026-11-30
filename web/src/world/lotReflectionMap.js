import { CompressedCubeTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three'
import { roomRadiance } from './lotMaterialsAssets/roomRadiance.js'

export const radianceRange = 64
let shared, owners = 0

function createMap() {
  const bytes = atob(roomRadiance)
  let offset = 0
  const faces = Array.from({length: 6}, () => {
    const mipmaps = []
    for (let size = 32; size >= 1; size /= 2) {
      const data = new Uint8Array(size * size * 4)
      for (let i = 0; i < data.length; i += 4) {
        const gray = bytes.charCodeAt(offset++)
        data[i] = data[i + 1] = data[i + 2] = gray
        data[i + 3] = 255
      }
      mipmaps.push({width: size, height: size, data})
    }
    return {width: 32, height: 32, mipmaps}
  })
  // Three's cube loader uses this layout for face-local mip chains. RGBA8
  // uploads uncompressed and is filterable on every WebGL2 implementation.
  const map = new CompressedCubeTexture(faces, RGBAFormat, UnsignedByteType)
  map.name = 'Reflexos de interior'
  map.userData.lotReflection = true
  map.colorSpace = SRGBColorSpace
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.isPMREMTexture = true
  map.needsUpdate = true
  return map
}

export function acquireReflectionMap() {
  shared ??= createMap()
  owners++
  let live = true
  return {
    texture: shared,
    dispose() {
      if (!live) return
      live = false
      if (--owners === 0) {
        shared.dispose()
        shared = null
      }
    },
  }
}
