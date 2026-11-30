import * as THREE from 'three'
import { finishScale, floorFinish } from './lotMaterials.js'

// Packed quads, one mesh per finish. Removing one tile moves the last quad
// into the vacated slot. A brush stroke usually uploads four vertices only.
class PaintedFinish {
  constructor(root, name, base) {
    this.name = name
    this.slots = []
    this.byKey = new Map()
    this.capacity = 0
    const material = base.clone()
    material.vertexColors = false
    material.polygonOffset = true
    material.polygonOffsetFactor = -1
    material.polygonOffsetUnits = -2
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
    this.mesh.name = 'Piso pintado/' + name
    this.mesh.frustumCulled = false
    this.mesh.receiveShadow = true
    this.mesh.visible = false
    this.mesh.renderOrder = 1
    root.add(this.mesh)
  }
  grow() {
    this.capacity = Math.max(8, this.capacity * 2)
    const geo = new THREE.BufferGeometry()
    const indices = this.capacity * 4 > 65535 ? new Uint32Array(this.capacity * 6) : new Uint16Array(this.capacity * 6)
    const positions = new Float32Array(this.capacity * 12), normals = new Float32Array(positions.length)
    const uvs = new Float32Array(this.capacity * 8)
    const old = this.mesh.geometry
    if (old.attributes.position) {
      positions.set(old.attributes.position.array)
      uvs.set(old.attributes.uv.array)
    }
    for (let i = 0; i < this.capacity; i++) {
      const v = i * 4
      indices.set([v, v+1, v+2, v, v+2, v+3], i * 6)
      for (let k = 0; k < 4; k++) normals[(v+k)*3 + 1] = 1
    }
    geo.setIndex(new THREE.BufferAttribute(indices, 1))
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    this.mesh.geometry = geo
    old.dispose()
  }
  write(slot, tile) {
    const { x, z, key } = tile
    const { position, uv } = this.mesh.geometry.attributes
    const scale = finishScale[this.name]
    const vertices = [[x,z], [x,z+1], [x+1,z+1], [x+1,z]]
    for (let i = 0; i < vertices.length; i++) {
      const [col, row] = vertices[i]
      position.setXYZ(slot * 4 + i, col, 0, row)
      uv.setXY(slot * 4 + i, row / scale, col / scale)
    }
    position.addUpdateRange(slot * 12, 12)
    uv.addUpdateRange(slot * 8, 8)
    position.needsUpdate = uv.needsUpdate = true
    this.byKey.set(key, slot)
    this.slots[slot] = tile
  }
  add(tile) {
    if (this.slots.length === this.capacity) this.grow()
    this.write(this.slots.length, tile)
    this.syncCount()
  }
  remove(key) {
    const slot = this.byKey.get(key)
    const last = this.slots.pop()
    this.byKey.delete(key)
    if (slot < this.slots.length) this.write(slot, last)
    this.syncCount()
  }
  syncCount() {
    this.mesh.geometry.setDrawRange(0, this.slots.length * 6)
    this.mesh.visible = this.slots.length > 0
  }
  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

export function createTileLayer(plan, materials) {
  const root = new THREE.Group()
  root.name = 'Revestimento por célula'
  const batches = new Map(), previous = new Map()
  function setTiles(rooms = []) {
    for (const incoming of rooms) {
      const room = plan.byCode.get(incoming.code)
      if (!room) continue
      const old = previous.get(room.code) || new Map(), next = new Map()
      const base = floorFinish(room)
      for (const tile of incoming.tiles || []) {
        const { col, row, material } = tile
        if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0 || col >= room.w || row >= room.h) continue
        const x = room.x + col, z = room.y + row, key = x + ':' + z
        if (plan.cells.get(key) !== room.code) continue
        const finish = floorFinish(room, material)
        if (finish === base || !material) next.delete(key)
        else next.set(key, { key, x, z, finish })
      }
      for (const [key, tile] of old) {
        if (next.get(key)?.finish !== tile.finish) batches.get(tile.finish).remove(key)
      }
      for (const [key, tile] of next) {
        if (old.get(key)?.finish === tile.finish) continue
        if (!batches.has(tile.finish)) batches.set(tile.finish, new PaintedFinish(root, tile.finish, materials[tile.finish]))
        batches.get(tile.finish).add(tile)
      }
      previous.set(room.code, next)
    }
  }
  setTiles(plan.rooms)
  return {
    root, setTiles,
    dispose() {
      for (const batch of batches.values()) batch.dispose()
      batches.clear()
      previous.clear()
      root.removeFromParent()
      root.clear()
    },
  }
}
