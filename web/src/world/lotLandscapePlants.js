import * as THREE from 'three'

const TAU = Math.PI * 2
const point = (x, y, z) => new THREE.Vector3(x, y, z)
export function gardenRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Fold along the midrib, lift the shoulder, then let the tip fall. A small
// root-to-tip luminance gradient keeps overlapping leaves legible in shade.
function leafGeometry(blade) {
  const pos = [], color = [], indices = []
  const segments = blade ? 5 : 3
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const width = Math.max(0.006, Math.sin(Math.PI * t) ** (blade ? 0.8 : 0.68))
    const rise = blade ? Math.sin(t * Math.PI * 0.72) : 0.36 * Math.sin(t * Math.PI) + 0.2 * t
    for (let col = -1; col <= 1; col++) {
      pos.push(t, rise - Math.abs(col) * width * 0.12, col * width * 0.5 + 0.045 * Math.sin(5 * t))
      const light = 0.72 + t * 0.18 + (col === 0 ? 0.1 : col * 0.06)
      color.push(light, light, light * 0.98)
    }
    if (i < segments) for (let j = 0; j < 2; j++) {
      const k = i * 3 + j
      indices.push(k,k+1,k+3, k+1,k+4,k+3)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export function preparePlants(batch) {
  batch.templates.leaf = leafGeometry(false)
  batch.templates.blade = leafGeometry(true)
}

const greens = ['#537650','#73905c','#88a565','#688855','#92a871']
const tropical = ['#477f63','#578a67','#6d985f','#396e57','#86a86e']
const pinks = ['#ae6886','#ca86a0','#d5a4b3','#c78397']

export function clump(batch, random, x, y, z, size, variety = 'tropical') {
  const spear = variety === 'sword'
  const leaves = spear ? 16 : 10
  for (let i = 0; i < leaves; i++) {
    const a = i * 2.39996 + random() * 0.32
    const r = 0.43 + random() * 0.58
    const reach = size * r * (spear ? 0.72 : 0.89)
    const high = size * (1.39 - r * 0.82) * (spear ? 1.15 : 1.28)
    batch.shape('folha', batch.templates.blade, x, y, z, reach, high, size * (spear ? 0.095 : 0.23),
      (spear ? greens : tropical)[i % 5], a)
  }
}

export function flowerSpike(batch, random, x, y, z, size, color = '#c66c50') {
  const tip = point(x + 0.06 * size, y + size, z)
  batch.branch('solid', point(x,y,z), tip, 0.026 * size, '#597651')
  for (let i = 0; i < 5; i++) {
    const w = (1 - i * 0.11) * size
    batch.shape('folha', batch.templates.blade, tip.x, tip.y - w * 0.24 + 0.03 * i, z,
      0.17 * w, 0.12 * w, 0.085 * w, i === 4 ? '#e5b46b' : color, i * 2.5 + random() * 0.2)
  }
}

export function rock(batch, random, x, y, z, size, tint = '#aca595') {
  batch.shape('rocha', batch.templates.stone, x, y + size * 0.17, z,
    size, size * (0.42 + random() * 0.24), size * (0.6 + random() * 0.35), tint, random() * TAU)
}

// A ramified crown with visible space between the limbs. Shoots carry paired
// folded leaves and the flowering specimen carries small terminal clusters.
export function gardenTree(batch, random, x, z, scale, blossom = false) {
  const bark = blossom ? '#d8cfb8' : '#c8b8a4'
  const trunk = point(x, 1.05 * scale, z + 0.08 * scale)
  batch.branch('casca', point(x, -0.04, z), trunk, 0.30 * scale, bark)
  for (let i = 0; i < 5; i++) {
    const a = TAU * i / 5 + random() * 0.6
    const base = point(x, (0.6 + 0.16 * i) * scale, z)
    const limb = point(x + Math.cos(a) * scale * 0.66, (1.75 + random() * 0.55) * scale, z + Math.sin(a) * scale * 0.66)
    batch.branch('casca', base, limb, (0.12 + random() * 0.04) * scale, bark)
    for (let j = 0; j < 4; j++) {
      const angle = a + (j - 1.5) * 0.70
      const reach = (0.3 + random() * 0.57) * scale
      const fork = point(limb.x + Math.cos(angle) * reach, limb.y + (0.36 + random() * 0.68) * scale, limb.z + Math.sin(angle) * reach)
      batch.branch('casca', limb, fork, 0.072 * scale, bark)
      for (let k = 0; k < 5; k++) {
        const shoot = angle + (k - 2) * 0.83 + random() * 0.29
        const run = (0.23 + random() * 0.45) * scale
        const tip = point(fork.x + Math.cos(shoot) * run, fork.y + (random() * 0.49 - 0.10) * scale, fork.z + Math.sin(shoot) * run)
        batch.branch('casca', fork, tip, 0.029 * scale, '#baa38c')
        for (let n = 0; n < 8; n++) {
          const t = (n + 0.55) / 8
          const p = new THREE.Vector3().lerpVectors(fork, tip, t)
          const sz = (0.19 + random() * 0.12) * scale
          const flowering = blossom && n >= 4 && k % 3 !== 0
          const palette = flowering ? pinks : greens
          const tint = palette[Math.floor(random() * palette.length)]
          batch.shape('folha', batch.templates.leaf, p.x, p.y, p.z, sz, sz * (0.6 + random()),
            sz * (flowering ? 0.76 : 0.55), tint, -shoot + (n % 2 ? 1 : -1) * (0.85 + random() * 0.5))
        }
      }
    }
  }
}

export function palm(batch, random, x, z, scale) {
  const crown = point(x + 0.18 * scale, 2.8 * scale, z + 0.08)
  batch.branch('casca', point(x, -0.04, z), crown, 0.23 * scale, '#a99174')
  for (let i = 0; i < 10; i++) {
    const a = i * 2.39996
    const length = (1.0 + random() * 0.45) * scale
    let last = crown
    for (let j = 1; j <= 8; j++) {
      const t = j / 8
      const p = point(crown.x + Math.cos(a) * length * t, crown.y + Math.sin(t * Math.PI * 1.15) * 0.39 * scale,
        crown.z + Math.sin(a) * length * t)
      batch.branch('solid', last, p, scale * (0.034 - t * 0.021), '#839062')
      for (const side of [-1, 1]) {
        const size = (0.24 + 0.31 * Math.sin(Math.PI * t)) * scale
        batch.shape('folha', batch.templates.blade, p.x,p.y,p.z, size, -size * 0.68, scale * 0.068,
          tropical[(i + j) % 5], -a + side * (1.25 - 0.65 * t))
      }
      last = p
    }
  }
}
