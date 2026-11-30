import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const paint = {
  tile: '#f4dfb7', cream: '#fff1d5', white: '#fff9e9', grout: '#beab92',
  clay: '#bb6249', ochre: '#d88e59', rose: '#e6a088', sage: '#92aa8b',
  moss: '#496b5c', pine: '#304f47', ink: '#303d3a', wood: '#bd8253',
  honey: '#dfa66c', oak: '#8b583c', steel: '#abbdbb', pewter: '#718785',
  brass: '#d7a85c', water: '#77a7a5', linen: '#e8cfab',
}

export function group(name, x = 0, y = 0, z = 0) {
  const node = new THREE.Group()
  node.name = name
  node.position.set(x, y, z)
  return node
}

// Bake rigid parts into indexed, vertex-coloured meshes. A pivot or cutaway
// remains independent, while all enamel/wood/cloth in it uses one draw.
export function createWorkshop() {
  const primitives = {
    box: new THREE.BoxGeometry(1, 1, 1),
    oval: new THREE.SphereGeometry(.5, 12, 8),
    drum: new THREE.CylinderGeometry(.5, .5, 1, 20),
    pot: new THREE.CylinderGeometry(.5, .40, 1, 20),
    ring: new THREE.TorusGeometry(.46, .04, 6, 24).rotateX(Math.PI / 2),
    tube: new THREE.CylinderGeometry(.5, .5, 1, 20, 1, true),
  }
  // Interior normals on hollow walls keep the basin readable from above.
  primitives.inside = primitives.tube.clone().scale(-1, 1, 1)
  primitives.inside.getAttribute('normal').array.forEach((v, i, a) => { a[i] = -v })
  const materials = [
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .78 }),
    new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .48, roughness: .35 }),
  ]
  const models = new Map()
  const owned = new Set(Object.values(primitives))
  const pose = new THREE.Object3D()
  const color = new THREE.Color()

  function model(key, draw, centerOnFloor = false) {
    if (!models.has(key)) {
      const parts = [[], []]
      // Dimensions are full local extents. Rotation angles are radians.
      function part(shape, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, metal = false) {
        const g = primitives[shape].clone()
        pose.position.set(x, y, z)
        pose.scale.set(w, h, d)
        pose.rotation.set(rx, ry, rz)
        pose.updateMatrix()
        g.applyMatrix4(pose.matrix)
        const rgb = new Float32Array(g.attributes.position.count * 3)
        color.set(tint)
        for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i)
        g.setAttribute('color', new THREE.BufferAttribute(rgb, 3))
        parts[Number(metal)].push(g)
      }
      draw(part)
      const meshes = []
      parts.forEach((list, i) => {
        if (!list.length) return
        const merged = mergeGeometries(list)
        list.forEach(piece => piece.dispose())
        merged.computeBoundingBox()
        merged.computeBoundingSphere()
        owned.add(merged)
        const mesh = new THREE.Mesh(merged, materials[i])
        mesh.castShadow = true
        mesh.receiveShadow = true
        meshes.push(mesh)
      })
      if (centerOnFloor && meshes.length) {
        const bounds = new THREE.Box3()
        for (const mesh of meshes) bounds.union(mesh.geometry.boundingBox)
        const center = bounds.getCenter(new THREE.Vector3())
        for (const mesh of meshes) mesh.position.set(-center.x, -bounds.min.y, -center.z)
      }
      models.set(key, meshes)
    }
    const result = group(key)
    for (const mesh of models.get(key)) result.add(mesh.clone())
    return result
  }

  function dispose() {
    if (!owned.size) return
    for (const geometry of owned) geometry.dispose()
    materials.forEach(material => material.dispose())
    models.clear()
    owned.clear()
  }
  return { model, dispose }
}
