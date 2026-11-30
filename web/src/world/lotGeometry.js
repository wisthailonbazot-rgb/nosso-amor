import * as THREE from 'three'
import { finishScale } from './lotMaterials.js'

const all = [0, 1, 2, 3]
const tallFaces = [[1, 3], [1, 4], [2, 4], [2, 3]]
export const normalizeQuarter = n => ((Math.round(n || 0) % 4) + 4) % 4

// Geometry is transformed once at construction. Per-material index runs let
// camera rotation change the cut direction without rebuilding or allocating.
export class LotGeometry {
  constructor(materials) {
    this.materials = materials
    this.buckets = new Map()
    this.runs = []
    this.mask = 0 // +wall face for a tall run, -face for its cut section
    this.root = new THREE.Group()
    this.root.name = 'Casa e território'
    this.templates = {
      box: new THREE.BoxGeometry(),
      round: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
      trunk: new THREE.CylinderGeometry(0.36, 0.5, 1, 7, 1, true),
      rock: new THREE.IcosahedronGeometry(0.5, 0),
      stone: new THREE.IcosahedronGeometry(0.5, 1),
    }
    this.transform = new THREE.Object3D()
    this.normalMatrix = new THREE.Matrix3()
    this.v = new THREE.Vector3()
    this.n = new THREE.Vector3()
    this.color = new THREE.Color()
  }
  bucket(mat) {
    if (!this.buckets.has(mat)) {
      this.buckets.set(mat, { pos: [], normal: [], uv: [], color: [], indices: new Map() })
    }
    return this.buckets.get(mat)
  }
  // The template supplies normals and optional vertex color. UVs are projected
  // at physical scale so a 10 m wall has the same grain size as a 1 m pier.
  shape(mat, geometry, x, y, z, w, h, d, tint = '#ffffff', yaw = 0, quaternion = null) {
    const g = this.bucket(mat)
    const offset = g.pos.length / 3
    const transform = this.transform
    transform.position.set(x, y, z)
    transform.scale.set(w, h, d)
    if (quaternion) transform.quaternion.copy(quaternion)
    else transform.rotation.set(0, yaw, 0)
    transform.updateMatrix()
    this.normalMatrix.getNormalMatrix(transform.matrix)
    const source = geometry.attributes
    const scale = finishScale[mat] || 1
    const color = this.color.set(tint)
    for (let i = 0; i < source.position.count; i++) {
      const v = this.v.fromBufferAttribute(source.position, i).applyMatrix4(transform.matrix)
      const n = this.n.fromBufferAttribute(source.normal, i).applyNormalMatrix(this.normalMatrix)
      g.pos.push(v.x, v.y, v.z)
      g.normal.push(n.x, n.y, n.z)
      if ((mat === 'rocha' || mat === 'casca') && source.uv) {
        g.uv.push(source.uv.getX(i) * Math.PI * w / scale, source.uv.getY(i) * h / scale)
      } else if (Math.abs(n.y) > 0.65) g.uv.push(v.z / scale, v.x / scale)
      else g.uv.push((Math.abs(n.x) > Math.abs(n.z) ? v.z : v.x) / scale, v.y / scale)
      const c = source.color
      g.color.push(color.r * (c ? c.getX(i) : 1), color.g * (c ? c.getY(i) : 1), color.b * (c ? c.getZ(i) : 1))
    }
    if (!g.indices.has(this.mask)) g.indices.set(this.mask, [])
    const indices = g.indices.get(this.mask)
    const index = geometry.index
    for (let i = 0; i < (index?.count ?? source.position.count); i++) indices.push(offset + (index ? index.getX(i) : i))
  }
  box(mat, x, bottom, z, w, h, d, tint, yaw = 0) {
    this.shape(mat, this.templates.box, x, bottom + h / 2, z, w, h, d, tint, yaw)
  }
  branch(mat, a, b, width, tint) {
    const axis = new THREE.Vector3().subVectors(b, a)
    const h = axis.length()
    if (h < 0.0001) return
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.divideScalar(h))
    this.shape(mat, this.templates.trunk, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, width, h, width, tint, 0, quat)
  }
  finish(quarter) {
    for (const [mat, data] of this.buckets) {
      const geo = new THREE.BufferGeometry()
      for (const [name, values, size] of [
        ['position', data.pos, 3], ['normal', data.normal, 3], ['color', data.color, 3], ['uv', data.uv, 2],
      ]) geo.setAttribute(name, new THREE.Float32BufferAttribute(values, size))
      const Type = data.pos.length / 3 > 65535 ? Uint32Array : Uint16Array
      const fixed = new Type(data.indices.get(0) || [])
      if (Array.from(data.indices.keys()).some(k => k !== 0)) {
        const variants = all.map(q => {
          const entries = Array.from(data.indices).filter(([mask]) => mask && (tallFaces[q].includes(Math.abs(mask)) === (mask > 0)))
          const slice = new Type(entries.reduce((n, [, indices]) => n + indices.length, 0))
          let offset = 0
          for (const [, indices] of entries) { slice.set(indices, offset); offset += indices.length }
          return slice
        })
        const array = new Type(fixed.length + Math.max(...variants.map(v => v.length)))
        array.set(fixed)
        geo.setIndex(new THREE.BufferAttribute(array, 1).setUsage(THREE.DynamicDrawUsage))
        this.runs.push({ geo, start: fixed.length, variants })
      } else geo.setIndex(new THREE.BufferAttribute(fixed, 1))
      geo.computeBoundingSphere()
      const mesh = new THREE.Mesh(geo, this.materials[mat])
      mesh.name = 'Lote/' + mat
      mesh.castShadow = ['rocha', 'casca', 'reboco', 'solid', 'metal', 'carvalho', 'deck', 'folha', 'pedra', 'barro'].includes(mat)
      mesh.receiveShadow = mat !== 'vidro'
      this.root.add(mesh)
    }
    for (const template of Object.values(this.templates)) template.dispose()
    this.buckets.clear()
    this.setViewQuarter(quarter)
  }
  setViewQuarter(value) {
    const q = normalizeQuarter(value)
    if (this.quarter === q) return
    this.quarter = q
    for (const { geo, start, variants } of this.runs) {
      const indices = variants[q]
      geo.index.array.set(indices, start)
      geo.index.clearUpdateRanges()
      if (indices.length) geo.index.addUpdateRange(start, indices.length)
      geo.index.needsUpdate = true
      geo.setDrawRange(0, start + indices.length)
    }
  }
  dispose() {
    for (const child of this.root.children) child.geometry?.dispose()
    this.runs.length = 0
    this.root.clear()
  }
}
