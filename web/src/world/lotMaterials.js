import * as THREE from 'three'

// Dimensions of one complete scan in world units. Both the floor and the
// paint buffer use U = global Z, V = global X, including across room borders.
export const finishScale = {
  agua: 1.2, rocha: 0.72, casca: 0.85, seixo: 1.5, saibro: 2.2, carvalho: 2.8, deck: 3.1, barro: 3.4, granilite: 2.1, pedra: 2.6,
  ladrilho: 1.05, linho: 0.52, gramado: 3.4, canteiro: 2, asfalto: 3.1, reboco: 2.2,
}

const finishes = {
  seixo: 'seixo', saibro: 'saibro', madeira: 'carvalho', carvalho: 'carvalho', taco: 'carvalho', deck: 'deck',
  ceramica: 'granilite', porcelanato: 'granilite', granilite: 'granilite',
  cimento: 'granilite', marmore: 'granilite', pedra: 'pedra', calcada: 'pedra',
  terracota: 'barro', barro: 'barro', ladrilho: 'ladrilho', hidraulico: 'ladrilho',
  carpete: 'linho', tapete: 'linho', grama: 'gramado', gramado: 'gramado',
}

export function floorFinish(room, value = room.floor) {
  const key = String(value || 'padrao').replace(/^(floor:|piso_)/, '')
  if (Object.hasOwn(finishes, key)) return finishes[key]
  if (room.outdoor) return 'gramado'
  if (room.code === 'cozinha') return 'granilite'
  if (room.code === 'varanda') return 'barro'
  return 'carvalho'
}

export function createLotMaterials() {
  const textures = new Map()
  const materials = {}
  const loader = new THREE.TextureLoader()
  function scan(name, isColor = true) {
    const texture = loader.load(new URL(`./lotMaterialsAssets/${name}.webp`, import.meta.url).href)
    texture.name = name
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
    texture.anisotropy = 4
    textures.set(name, texture)
    return texture
  }
  function make(name, props) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, ...props })
    mat.name = 'Lote/' + name
    materials[name] = mat
    return mat
  }
  for (const name of Object.keys(finishScale)) {
    const mat = make(name, { map: scan(name) })
    if (['carvalho', 'barro', 'granilite'].includes(name)) {
      mat.normalMap = scan(name + '-n', false)
      mat.normalScale.setScalar(name === 'barro' ? 0.7 : 0.4)
      mat.roughness = name === 'granilite' ? 0.58 : 0.72
    }
  }
  make('solid', {})
  make('metal', { roughness: 0.47, metalness: 0.24 })
  make('folha', { side: THREE.DoubleSide, roughness: 0.72 })
  make('vidro', { transparent: true, opacity: 0.18, roughness: 0.18, metalness: 0.12, depthWrite: false, side: THREE.DoubleSide })
  const water = materials.agua
  water.normalMap = scan('agua-n', false)
  water.normalScale.setScalar(0.28)
  water.roughness = 0.40
  water.metalness = 0.025
  return {
    materials,
    dispose() {
      for (const mat of Object.values(materials)) mat.dispose()
      for (const texture of textures.values()) texture.dispose()
    },
  }
}
