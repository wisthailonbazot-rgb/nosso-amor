import * as THREE from 'three'

import {irisTexture,cornealLight} from './optics.js'
import {lidTrack} from './eyelid.js'
import {addCoatDetail} from '../petCoatDetail.js'
import {acquireCoat, atlasUV} from './coat.js'

const TAU = Math.PI * 2
const WHITE = new THREE.Color(1, 1, 1)
const X = new THREE.Vector3(1, 0, 0)
const Z = new THREE.Vector3(0, 0, 1)

export const mix = (a, b, t) => a.clone().lerp(b, THREE.MathUtils.clamp(t, 0, 1))
export const color = value => new THREE.Color(value)
export const smooth = (lo, hi, x) => THREE.MathUtils.smoothstep(x, lo, hi)

// Small periodic height field. The grain runs along each sculpted section, so
// it follows the cheeks, breast and legs even as the skin deforms.
function grainTexture() {
  const size = 128
  const data = new Uint8Array(size * size * 4)
  let seed = 847
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296)
  const field = new Float32Array(size * size).fill(0.5)
  for (let i = 0; i < 4700; i++) {
    const x = random() * size, y = random() * size
    const length = 2 + Math.floor(random() * 10)
    const strength = (random() - 0.48) * 0.55
    for (let j = 0; j < length; j++) {
      const k = (Math.floor(x + j * 0.18) % size) + (Math.floor(y + j) % size) * size
      field[k] += strength * Math.sin((j + 0.5) / length * Math.PI)
    }
  }
  for (let i = 0; i < field.length; i++) {
    const gray = Math.round(255 * THREE.MathUtils.clamp(field[i], 0, 1))
    data.set([gray, gray, gray, 255], i * 4)
  }
  const texture = new THREE.DataTexture(data, size, size)
  texture.channel = 1
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

function stream() {
  return { position: [], color: [], furMask: [], uv: [], uv1: [], skinIndex: [], skinWeight: [], index: [], seams: [] }
}

function vertex(buf, p, c, u, v, weights, tile=2, furMask=1, opticUV) {
  const i = buf.position.length / 3
  buf.position.push(p.x, p.y, p.z)
  buf.color.push(c.r, c.g, c.b)
  buf.furMask.push(furMask)
  buf.uv.push(...(opticUV || atlasUV(tile,u,v)))
  buf.uv1.push(u*2,v*2)
  const [first, second = first, blend = 0] = weights
  buf.skinIndex.push(first.userData.index, second.userData.index, 0, 0)
  buf.skinWeight.push(1 - blend, blend, 0, 0)
  return i
}

function cubic(a, b, c, d, t) {
  return b + 0.5 * t * ((c - a) + t * (2*a - 5*b + 4*c - d + t * (3*b - a - 3*c + d)))
}

function sample(rows, f) {
  const i = Math.min(rows.length - 2, Math.floor(f))
  const a = rows[Math.max(0, i - 1)], b = rows[i], c = rows[i + 1], d = rows[Math.min(i + 2, rows.length - 1)]
  return b.map((_, k) => cubic(a[k], b[k], c[k], d[k], f - i))
}

const signedPow = (x, power) => Math.sign(x) * Math.abs(x) ** power

export function makeSurface(species, options={}) {
  const sceneDetail = options.detail === 'scene'
  const skin = stream(), gloss = stream()
  const bones = []
  const eyelids=[]
  const gaze=new THREE.Vector2()
  let lidAttributes,lastClosure=-1
  function blink(value) {
    if(!lidAttributes || Math.abs(value-lastClosure)<.0005)return
    lastClosure=value
    lidAttributes.position.clearUpdateRanges()
    lidAttributes.normal.clearUpdateRanges()
    for(const track of eyelids)track(lidAttributes,value)
    lidAttributes.position.needsUpdate=true
    lidAttributes.normal.needsUpdate=true
  }
  const root = new THREE.Group()
  function joint(name, parent, position) {
    const bone = new THREE.Bone()
    bone.name = name
    bone.userData.index = bones.length
    bone.userData.bind = new THREE.Vector3(...position)
    bone.position.copy(bone.userData.bind)
    if (parent) bone.position.sub(parent.userData.bind)
    ;(parent || root).add(bone)
    bones.push(bone)
    return bone
  }

  function brush(bone, origin = bone.userData.bind.toArray(), scale = [1, 1, 1], mask=1) {
    const place = p => p.set(p.x * scale[0] + origin[0], p.y * scale[1] + origin[1], p.z * scale[2] + origin[2])
    // Each row is a center in 3D and two perpendicular radii. Neighboring
    // sections may have different bones; normals stay continuous at a joint.
    function loft(rows, paint, opt = {}) {
      const { power = 1, rotation, weights } = opt
      const fullSides = opt.sides ?? 16, fullSteps = opt.steps ?? 3
      // Keep every authored section, joint and cap. Multiples of four retain
      // the lateral and vertical extrema of the larger cross-sections.
      const sides = sceneDetail && fullSides >= 8 ? Math.max(8, 4 * Math.round(fullSides * .72 / 4)) : fullSides
      const steps = sceneDetail ? Math.max(1, Math.round(fullSteps * .72)) : fullSteps
      const buf = opt.shiny ? gloss : skin
      const base = buf.position.length / 3
      const count = (rows.length - 1) * steps
      const start = new THREE.Vector3(...rows[0].slice(0,3))
      const end = new THREE.Vector3(...rows.at(-1).slice(0,3))
      const axis = opt.axis || (Math.abs(end.clone().sub(start).normalize().x) > 0.8 ? Z : X)
      const constant = typeof paint !== 'function'
      const pigment = constant ? color(paint) : null
      for (let r = 0; r <= count; r++) {
        const f = r / steps
        const row = sample(rows, f)
        const before = sample(rows, Math.max(0, f - 0.015))
        const after = sample(rows, Math.min(rows.length - 1, f + 0.015))
        const tangent = opt.direction || new THREE.Vector3(after[0]-before[0], after[1]-before[1], after[2]-before[2]).normalize()
        const up = new THREE.Vector3().crossVectors(tangent, axis).normalize()
        const across = new THREE.Vector3().crossVectors(up, tangent)
        const influence = weights ? weights(f) : [bone]
        const t = r/count
        for (let j = 0; j <= sides; j++) {
          const a = j / sides * TAU
          const nx = Math.cos(a), ny = Math.sin(a)
          const point = new THREE.Vector3(row[0], row[1], row[2])
          point.addScaledVector(across, Math.max(0.0001, row[3]) * signedPow(nx, power))
          point.addScaledVector(up, Math.max(0.0001, row[4]) * signedPow(ny, power))
          if (opt.sculpt) opt.sculpt(point,row,nx,ny,t)
          if (rotation) point.sub(rotation.center).applyEuler(rotation.euler).add(rotation.center)
          const tint = constant ? pigment : paint(t, nx, ny, point, a)
          const localPoint=typeof opt.furMask==='function'?point.clone():point
          const uv=opt.projectUV?.(t,point,j/sides)
          vertex(buf, place(point), tint, uv?uv[0]:j/sides, uv?uv[1]:t, opt.vertexWeights?opt.vertexWeights(f,nx,ny):influence, opt.tile, opt.shiny?0:typeof opt.furMask==='function'?opt.furMask(t,nx,ny,localPoint):opt.furMask ?? mask, opt.shiny ? [.001,.001] : null)
          if (r && j) {
            const i = base + r*(sides + 1) + j
            buf.index.push(i-sides-2, i-sides-1, i, i-sides-2, i, i-1)
          }
        }
        buf.seams.push([base+r*(sides+1), base+r*(sides+1)+sides])
      }
      if (start.distanceToSquared(end)>1e-10) {
        for (const f of [0,rows.length-1]) {
          if (Math.max(rows[f][3],rows[f][4])<.001) continue
          const point=new THREE.Vector3(...rows[f].slice(0,3))
          if (rotation) point.sub(rotation.center).applyEuler(rotation.euler).add(rotation.center)
          const t=f/(rows.length-1)
          const capColor=constant?pigment:paint(t,0,0,point,0)
          const uv=opt.projectUV?.(t,point,.5)
          const anchor=vertex(buf,place(point),capColor,uv?uv[0]:.5,uv?uv[1]:t,weights?weights(f):[bone],opt.tile,0,opt.shiny?[.001,.001]:null)
          const first=base+t*count*(sides+1)
          for(let j=0;j<sides;j++) {
            if(t) buf.index.push(anchor,first+j,first+j+1)
            else buf.index.push(anchor,first+j+1,first+j)
          }
        }
      }
    }

    function oval(center, radii, paint, opt = {}) {
      const [x,y,z] = center, [w,h,l] = radii
      const tiny=Math.max(w*scale[0],h*scale[1],l*scale[2])<.019
      const rings=sceneDetail?(tiny?4:6):(tiny?5:8)
      const rows = Array.from({length: rings+1}, (_, i) => {
        const a = Math.PI * i / rings
        return [x,y,z-l*Math.cos(a), w*Math.sin(a),h*Math.sin(a)]
      })
      const rotation = opt.angles && {center: new THREE.Vector3(...center), euler: new THREE.Euler(...opt.angles)}
      loft(rows, paint, {sides:tiny?10:16, steps: 1, ...opt, rotation})
    }

    // A thin two-sided membrane with a shared ridge and a scalloped trailing edge.
    function sheet(points, faces, paint, weights) {
      const base = skin.position.length / 3
      points.forEach((p, i) => vertex(skin, place(new THREE.Vector3(...p)), color(paint[i] || WHITE), 0.5+p[0], 0.5+p[2], weights?.[i] || [bone],2,0))
      for (const [a,b,c] of faces) skin.index.push(base+a, base+b, base+c)
    }
    function patch(cols,rows,sample,{shiny=false,flip=false,closure}={}) {
      const buf=shiny?gloss:skin
      const base=buf.position.length/3
      if(closure)eyelids.push(lidTrack(base,cols,rows,flip,closure,sceneDetail?2:4))
      for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
        const u=i/cols, v=j/rows
        const {point,tint,uv,weights=[bone],furMask=mask}=sample(u,v)
        const idx=vertex(buf,place(point),tint,u,v,weights,2,furMask,uv)
        if (!i || !j) continue
        const a=idx-cols-2,b=idx-cols-1,c=idx,d=idx-1
        if (flip) buf.index.push(a,c,b,a,d,c)
        else buf.index.push(a,b,c,a,c,d)
      }
    }
    return {loft, oval, sheet, patch}
  }

  function finish() {
    root.updateMatrixWorld(true)
    const skeleton = new THREE.Skeleton(bones)
    const grain = grainTexture()
    const optics=irisTexture(species)
    const coat = acquireCoat(species)
    const meshes = []
    let releaseDetail
    for (const buf of [skin, gloss]) {
      if (!buf.index.length) continue
      const g = new THREE.BufferGeometry()
      for (const [key, size] of [['position',3], ['color',3], ['uv',2], ['uv1',2], ['furMask',1], ['skinIndex',4], ['skinWeight',4]]) {
        const Attribute = key === 'skinIndex' ? THREE.Uint16BufferAttribute : THREE.Float32BufferAttribute
        g.setAttribute(key, new Attribute(buf[key], size))
      }
      g.setIndex(buf.index)
      g.computeVertexNormals()
      const n = g.attributes.normal
      const a = new THREE.Vector3(), b = new THREE.Vector3()
      for (const [i,j] of buf.seams) {
        a.fromBufferAttribute(n,i).add(b.fromBufferAttribute(n,j)).normalize()
        n.setXYZ(i,a.x,a.y,a.z)
        n.setXYZ(j,a.x,a.y,a.z)
      }
      const matte = buf === skin
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true, roughness: matte ? 0.84 : 0.30, metalness: 0,
        side: matte ? THREE.DoubleSide : THREE.FrontSide,
        map: matte ? coat.texture : optics,
        bumpMap: matte ? grain : null, bumpScale: 0.0010,
      })
      if(matte) {
        lidAttributes=g.attributes
        lidAttributes.position.setUsage(THREE.DynamicDrawUsage)
        lidAttributes.normal.setUsage(THREE.DynamicDrawUsage)
      } else cornealLight(material,gaze)
      const mesh = new THREE.SkinnedMesh(g,material)
      mesh.name = matte ? 'Pelagem, plumagem e adornos' : 'Olhos, focinho e queratina'
      mesh.bind(skeleton)
      if (matte && options.detail==='close') releaseDetail=addCoatDetail(mesh,species)
      mesh.castShadow = true
      mesh.receiveShadow = matte || options.detail==='close'
      // All six rigs (including extended wings, flight and their tails) fit
      // within this local bound. Avoid per-frame CPU skinning for culling.
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0,0.45,0), 1.35)
      root.add(mesh)
      meshes.push(mesh)
    }
    return () => {
      releaseDetail?.()
      eyelids.length=0
      lidAttributes=null
      for (const mesh of meshes) { mesh.geometry.dispose(); mesh.material.dispose() }
      skeleton.dispose()
      optics.dispose()
      coat.release()
      grain.dispose()
      root.clear()
    }
  }
  return {root, joint, brush, finish, blink, gaze, sceneDetail}
}
