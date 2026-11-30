import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export function runnerProps() {
  const owned = new Set(),
    own = (o) => {
      owned.add(o)
      return o
    }
  const materials = new Map()
  function material(color) {
    if (!materials.has(color))
      materials.set(color, own(new THREE.MeshStandardMaterial({ color, roughness: 0.77 })))
    return materials.get(color)
  }
  const sphere = own(new THREE.SphereGeometry(0.5, 16, 10))
  const stone = own(new THREE.IcosahedronGeometry(0.5, 1))
  const barrel = own(new THREE.CylinderGeometry(0.49, 0.5, 1, 14))
  const cube = own(new THREE.BoxGeometry())
  function part(group, geo, x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, material(color))
    m.scale.set(w, h, d)
    m.position.set(x, y, z)
    m.rotation.set(rx, ry, rz)
    m.castShadow = true
    m.receiveShadow = true
    group.add(m)
    return m
  }
  const finish = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.77 }))
  function packed(group) {
    const pieces = group.children.map((child) => {
      child.updateMatrix()
      const geo = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone()
      geo.applyMatrix4(child.matrix)
      const colors = new Float32Array(geo.attributes.position.count * 3)
      for (let i = 0; i < colors.length; i += 3) child.material.color.toArray(colors, i)
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      return geo
    })
    const mesh = new THREE.Mesh(own(mergeGeometries(pieces)), finish)
    for (const geo of pieces) geo.dispose()
    mesh.castShadow = true
    mesh.receiveShadow = true
    return mesh
  }
  function obstacle(type) {
    const g = new THREE.Group()
    if (type === 'pedra') {
      part(g, stone, 0, 0.116, 0, 0.39, 0.29, 0.3, '#807f70', 0.16, 0.57, -0.11)
      part(g, stone, 0.14, 0.044, 0.07, 0.13, 0.1, 0.12, '#a89d85', 0, 0.4)
    } else if (type === 'tronco') {
      part(g, barrel, 0, 0.123, 0, 0.235, 0.51, 0.235, '#79563c', 1.05, 0, 0.29)
      for (const [r, color] of [
        [0.219, '#c59c6a'],
        [0.15, '#a67c50'],
        [0.121, '#cfab77'],
        [0.054, '#a5845d']
      ]) {
        const end = part(g, barrel, 0, 0.123, 0, r, 0.007, r, color, 1.05, 0, 0.29)
        end.translateY(0.255 + (1 - r) * 0.022)
      }
      part(g, barrel, -0.06, 0.202, -0.03, 0.062, 0.13, 0.062, '#755a41', -0.48, 0, 0.25)
    } else if (type === 'galho') {
      part(g, barrel, -0.02, 0.73, -0.65, 0.12, 1.52, 0.13, '#826448', 0, 0, -0.06)
      part(g, barrel, 0, 0.81, -0.24, 0.085, 0.98, 0.087, '#795d42', 1.53, 0.05)
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4
        part(
          g,
          sphere,
          0.06 * Math.sin(a),
          0.68 + 0.062 * Math.sin(i),
          -0.5 + i * 0.095,
          0.17,
          0.27,
          0.095,
          i % 2 ? '#66844e' : '#889356',
          0.12,
          a,
          0.4 * Math.sin(a)
        )
      }
    } else if (type === 'abelha') {
      for (const [x, y, s] of [
        [0, 0.64, 1],
        [-0.065, 0.91, 0.7],
        [0.06, 1.15, 0.59]
      ]) {
        part(g, sphere, x, y, 0, 0.21 * s, 0.144 * s, 0.15 * s, '#e2a53d')
        part(g, sphere, x + 0.026 * s, y, 0, 0.05 * s, 0.149 * s, 0.154 * s, '#584d43')
        part(g, sphere, x - 0.085 * s, y + 0.012 * s, 0, 0.087 * s, 0.11 * s, 0.113 * s, '#584d43')
        for (const side of [-1, 1])
          part(
            g,
            sphere,
            x + 0.018 * s,
            y + 0.083 * s,
            side * 0.04 * s,
            0.074 * s,
            0.13 * s,
            0.029 * s,
            '#e9e6d0',
            side * 0.59,
            0,
            -0.24
          )
      }
    } else if (type === 'ossinho') {
      part(g, cube, 0, 0.82, 0, 0.22, 0.064, 0.071, '#f0d7a4', 0, 0, 0.12)
      for (const side of [-1, 1])
        for (const dy of [-0.036, 0.036])
          part(g, sphere, side * 0.096, 0.82 + dy + side * 0.014, 0, 0.096, 0.087, 0.092, '#ecd3a1')
    } else {
      const biscuit = part(g, barrel, 0, 0.195, 0, 0.22, 0.074, 0.22, '#d39a49', 1.22, -0.12)
      const stamp = part(g, sphere, 0, 0.184, 0.045, 0.079, 0.069, 0.018, '#83512e')
      stamp.rotation.x = biscuit.rotation.x - 1.55
      for (let i = 0; i < 3; i++)
        part(
          g,
          sphere,
          (i - 1) * 0.039,
          0.233 - Math.abs(i - 1) * 0.012,
          0.034,
          0.031,
          0.039,
          0.015,
          '#83512e'
        )
    }
    return packed(g)
  }
  function toy() {
    const g = new THREE.Group()
    part(g, sphere, 0, 0, 0, 2, 2, 2, '#f18c41')
    for (const side of [-1, 1]) {
      const points = []
      for (let i = 0; i < 68; i++) {
        const a = (i / 68) * Math.PI * 2,
          lat = side * (0.47 + 0.17 * Math.cos(2 * a))
        points.push(
          new THREE.Vector3(Math.cos(lat) * Math.cos(a), Math.sin(lat), Math.cos(lat) * Math.sin(a))
        )
      }
      const seam = own(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 68, 0.036, 5, true))
      part(g, seam, 0, 0, 0, 1, 1, 1, side > 0 ? '#fff0c8' : '#47665a')
    }
    return packed(g)
  }
  function timerArc() {
    const geometry = own(new THREE.RingGeometry(1.22, 1.32, 56, 1, Math.PI / 2))
    const rim = own(
      new THREE.MeshBasicMaterial({
        color: 0xffedba,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.87
      })
    )
    const arc = new THREE.Mesh(geometry, rim)
    arc.renderOrder = 5
    return arc
  }
  return {
    obstacle,
    toy,
    timerArc,
    dispose() {
      for (const r of owned) r.dispose()
    }
  }
}
