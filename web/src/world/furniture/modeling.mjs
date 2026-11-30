// Offline modeling helpers. Only furniture3d.js is imported by the game.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

import { hasGrain } from './surfaceMaps.mjs'

const surfaces = {
  wood: [.56, 0], cloth: [.97, 0], ceramic: [.28, .04], metal: [.27, .76],
  matte: [.73, .02], stone: [.91, .02], foliage: [.8, 0], water: [.17, .14], kilim: [.96,0], quilt: [.88,0],
  glass: [.085, 0, .16], glassTinted: [.105, 0, .5], enamel: [.32,.06], glow: [.43, 0],
}

const palette = {
  cognac:['#ae6653','cloth'], apricot:['#ce8974','cloth'], welt:['#b47362','cloth'],
  fjord:['#47696e','cloth'], sea:['#618187','cloth'], tealwelt:['#57777a','cloth'],
  oat:['#e6d8bd','cloth'], stitch:['#e0bba3','cloth'], quilt:['#78a09b','quilt'],
  quiltEdge:['#618b89','quilt'], throw:['#b66f54','cloth'], linenStripe:['#e7c79c','cloth'],
  oak:['#b77947','wood'], honey:['#d9a56a','wood'], walnut:['#684334','wood'], endgrain:['#93643f','wood'],
  cream:['#f4e8cf','cloth'], linen:['#d3c6af','cloth'], coral:['#d36c56','cloth'], indigo:['#3a5e78','cloth'],
  rose:['#bc6375','cloth'], ochre:['#e2a449','cloth'], sage:['#85a58c','cloth'],
  mint:['#88c3b2','ceramic'], glaze:['#eee8da','ceramic'], clay:['#c47652','ceramic'],
  iron:['#39464b','metal'], steel:['#a3b4b5','metal'], brass:['#c79953','metal'],
  basalt:['#626762','stone'], limestone:['#dbc9ad','stone'], sandstone:['#b89b79','stone'],
  leaf:['#558753','foliage'], forest:['#396948','foliage'], sprout:['#8eaf62','foliage'],
  lavender:['#9977ba','foliage'], lilac:['#b79dd0','foliage'], bloom:['#df856b','foliage'],
  dark:['#303337','matte'], ink:['#183444','matte'], soil:['#614838','stone'], shell:['#ebe4d6','matte'],
  poolblue:['#47adbc','water'], ripple:['#a1d9d3','water'], glass:['#cbe6e8','glass'],
  flame:['#ffcd63','glow'], wax:['#fff0d4','matte'],
}
const finishes = new Map()
function material(finish) {
  if (finishes.has(finish)) return finishes.get(finish)
  const [roughness, metalness, opacity = 1] = surfaces[finish]
  const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness,
    opacity, transparent: opacity < 1, side: opacity < 1 ? T.DoubleSide : T.FrontSide })
  if (finish === 'glow') mat.emissive.set('#ee9237').multiplyScalar(.45)
  mat.name = finish
  finishes.set(finish, mat)
  return mat
}
const vec = p => new T.Vector3(...p)

export class Model {
  parts = new Map()
  sources = new Set()

  addGeometry(geometry, transform, color, finish) {
    let geo = geometry.clone()
    for (const attribute of Object.keys(geo.attributes)) {
      if (attribute !== 'position' && attribute !== 'normal') geo.deleteAttribute(attribute)
    }
    geo.applyMatrix4(transform)
    if (!geo.attributes.normal) geo.computeVertexNormals()
    if (!geo.index) geo = mergeVertices(geo, 1e-6)
    if (hasGrain(finish)) {
      geo.computeBoundingBox()
      const size = geo.boundingBox.getSize(new T.Vector3())
      const { position, normal } = geo.attributes
      const uv = new Float32Array(position.count * 2)
      const repeat = finish === 'cloth' ? .28 : 1.15
      for (let i=0;i<position.count;i++) {
        const x=position.getX(i),y=position.getY(i),z=position.getZ(i)
        const nx=Math.abs(normal.getX(i)), ny=Math.abs(normal.getY(i)), nz=Math.abs(normal.getZ(i))
        let u,v
        if (ny>nx && ny>nz) { u=x;v=z }
        else if (nx>nz) { [u,v]=size.y>size.z ? [y,z] : [z,y] }
        else { [u,v]=size.y>size.x ? [y,x] : [x,y] }
        if (finish === 'kilim') {
          uv[i*2]=x/2.69+.5;uv[i*2+1]=z/1.72+.5
        } else {
          uv[i*2]=u/repeat;uv[i*2+1]=v/repeat
        }
      }
      geo.setAttribute('uv',new T.BufferAttribute(uv,2))
    }
    const rgb = [color.r, color.g, color.b].map(channel => Math.round(T.MathUtils.clamp(channel, 0, 1) * 65535))
    const colors = new Uint16Array(geo.attributes.position.count * 3)
    for (let i = 0; i < colors.length; i += 3) colors.set(rgb, i)
    geo.setAttribute('color', new T.BufferAttribute(colors, 3, true))
    if (!this.parts.has(finish)) this.parts.set(finish, [])
    this.parts.get(finish).push(geo)
  }

  solid(geometry, p, paint, rotation = [0,0,0], scales = [1,1,1]) {
    const [color, finish] = palette[paint]
    const quaternion = rotation.isQuaternion ? rotation : new T.Quaternion().setFromEuler(new T.Euler(...rotation))
    this.addGeometry(geometry, new T.Matrix4().compose(vec(p), quaternion, vec(scales)), new T.Color(color), finish)
  }
  box(x,y,z,w,h,d,paint, rotation = [0,0,0], bevel = 0) {
    const geo = bevel ? new RoundedBoxGeometry(w,h,d,1,Math.min(w/3,h/3,d/3,bevel)) : new T.BoxGeometry(w,h,d)
    this.solid(geo,[x,y,z],paint,rotation)
  }
  ball(x,y,z,rx,ry,rz,paint,rotation = [0,0,0], segments = 12) {
    this.solid(new T.SphereGeometry(1,segments,8),[x,y,z],paint,rotation,[rx,ry,rz])
  }
  cylinder(x,y,z,top,bottom,h,paint, rotation = [0,0,0],segments = 24) {
    this.solid(new T.CylinderGeometry(top,bottom,h,segments),[x,y,z],paint,rotation)
  }
  beam(start,end,r,paint, top = r, segments = 10) {
    const a = vec(start), b = vec(end), axis = b.clone().sub(a)
    const direction = new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),axis.clone().normalize())
    this.solid(new T.CylinderGeometry(top,r,axis.length(),segments),a.lerp(b,.5).toArray(),paint,direction)
  }
  tube(points,r,paint,segments = 16) {
    const curve = new T.CatmullRomCurve3(points.map(vec))
    this.solid(new T.TubeGeometry(curve,segments,r,7,false),[0,0,0],paint)
  }
  lathe(x,y,z,profile,paint,scale = [1,1,1]) {
    this.solid(new T.LatheGeometry(profile.map(([r,h])=>new T.Vector2(r,h)),32),[x,y,z],paint,[0,0,0],scale)
  }
  extrusion(points, depth, p, paint, rotation = [0,0,0], holes = []) {
    const path = points => new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)))
    const outline = path(points)
    outline.holes = holes.map(path)
    const geo = new T.ExtrudeGeometry(outline,{depth,bevelEnabled:false})
    geo.translate(0,0,-depth/2)
    this.solid(geo,p,paint,rotation)
  }
  import(name, scene, x, floor, z, w, h, d, yaw = 0, { include, fabric } = {}) {
    this.sources.add(name)
    scene.updateMatrixWorld(true)
    const bounds = new T.Box3().setFromObject(scene,true)
    const center = bounds.getCenter(new T.Vector3())
    const size = bounds.getSize(new T.Vector3())
    const matrix = new T.Matrix4().makeTranslation(x,floor,z)
      .multiply(new T.Matrix4().makeRotationY(yaw))
      .multiply(new T.Matrix4().makeScale(w/size.x,h/size.y,d/size.z))
      .multiply(new T.Matrix4().makeTranslation(-center.x,-bounds.min.y,-center.z))
    scene.traverse(node => {
      if (!node.isMesh) return
      const mat = node.material
      if (include && !include.includes(mat.name)) return
      const finish = /carpet|fur/i.test(mat.name) ? 'cloth'
        : /wood/i.test(mat.name) ? 'wood' : /metal(Light|Medium|Dark)/i.test(mat.name) ? 'enamel' : /metal/i.test(mat.name) ? 'metal'
        : /plant/i.test(mat.name) ? 'foliage' : mat.transparent ? 'glassTinted' : 'ceramic'
      this.addGeometry(node.geometry,matrix.clone().multiply(node.matrixWorld),fabric ? new T.Color(1,1,1) : mat.color.clone().convertSRGBToLinear(),fabric || finish)
    })
  }
  build(name) {
    const group = new T.Group()
    group.name = name
    for (const [finish, geometries] of this.parts) {
      const geom = mergeVertices(mergeGeometries(geometries), 1e-6)
      const mesh = new T.Mesh(geom,material(finish))
      mesh.name = name + '_' + finish
      group.add(mesh)
    }
    const bounds = new T.Box3().setFromObject(group,true)
    const center = bounds.getCenter(new T.Vector3())
    for (const mesh of group.children) mesh.geometry.translate(-center.x,-bounds.min.y,-center.z)
    const armrestCap=this.armrestCap && {...this.armrestCap,z:this.armrestCap.z-center.z}
    return { group, depth: bounds.max.z - bounds.min.z, armrestCap }
  }
}
