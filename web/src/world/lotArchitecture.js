import * as THREE from 'three'
import { createLotMaterials, floorFinish } from './lotMaterials.js'
import { LotGeometry } from './lotGeometry.js'
import { createTileLayer } from './lotTiles.js'
import { createPartitionLayer } from './lotPartitions.js'
import { addLandscape } from './lotLandscape.js'
import { retractedDoor } from './lotDoorLeaf.js'

const WALL = 2.14
const paint = { rosa: '#eabdc4', azul: '#afc9d1', verde: '#aac0a7' }
const roomPaint = { sala: '#e9e0c9', cozinha: '#aac2ae', quarto: '#ede1d2', varanda: '#d3b69b' }
const charcoal = '#48554e'
const bronze = '#ad8c5b'

// Positive "offset" is always into the owner's room. The same joinery can
// therefore be used on either axis and on either side of the house.
function wallCoordinates(batch, e) {
  const upright = e.axis === 'v'
  return (mat, along, offset, bottom, length, height, depth, tint) => {
    const side = offset * e.inward
    batch.box(mat, e.x + (upright ? side : along), bottom, e.y + (upright ? along : side),
      upright ? depth : length, height, upright ? length : depth, tint)
  }
}

function wallRuns(plan) {
  const lines = new Map()
  for (const e of plan.edges) {
    const v = e.axis === 'v'
    const before = plan.byCode.get(plan.cells.get((e.x - Number(v)) + ':' + (e.y - Number(!v))))
    const after = plan.byCode.get(plan.cells.get(e.x + ':' + e.y))
    const room = before && !before.outdoor ? before : after
    if (!room) continue
    const inward = room === before ? -1 : 1
    const face = v ? (inward > 0 ? 1 : 2) : (inward > 0 ? 3 : 4)
    const key = [room.code, e.axis, v ? e.x : e.y, face, Boolean(e.internal)].join('/')
    if (!lines.has(key)) lines.set(key, [])
    lines.get(key).push({ ...e, room, inward, face, at: v ? e.y : e.x })
  }
  const runs = []
  for (const segments of lines.values()) {
    segments.sort((a, b) => a.at - b.at)
    let run = null
    for (const e of segments) {
      if (run && !run.door && !e.door && run.at + run.length === e.at) run.length++
      else { run = { ...e, length: 1 }; runs.push(run) }
    }
  }
  return runs
}

// A perforated ceramic block. Square perimeter and four-lobed opening are
// connected front-to-back so light and sightlines really pass through it.
function breezeBlock() {
  const positions = [], indices = []
  const count = 24
  for (const z of [-0.5, 0.5]) {
    for (const outer of [true, false]) {
      for (let i = 0; i < count; i++) {
        const a = i * Math.PI * 2 / count
        const x = Math.cos(a), y = Math.sin(a)
        const r = outer ? 0.5 / Math.max(Math.abs(x), Math.abs(y)) : 0.337 + 0.082 * Math.cos(a * 4)
        positions.push(x * r, y * r, z)
      }
    }
  }
  function strip(first, second, reverse) {
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count
      const a = first + i, b = first + j, c = second + i, d = second + j
      indices.push(...(reverse ? [a, c, b, b, c, d] : [a, b, c, b, d, c]))
    }
  }
  strip(0, count, true)
  strip(2 * count, 3 * count, false)
  strip(0, 2 * count, false)
  strip(count, 3 * count, true)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  const faceted = geo.toNonIndexed()
  faceted.computeVertexNormals()
  geo.dispose()
  return faceted
}

function windowBay(batch, e, box, start, width, tint, screen, sill) {
  const center = start + width / 2
  const head = 1.84
  box('reboco', center, 0, 0, width, sill, 0.18, tint)
  box('reboco', center, 0, head, width, WALL - head, 0.18, tint)
  box('pedra', center, 0.018, sill, width + 0.11, 0.068, 0.32, '#f4ecdc')
  if (screen) {
    const cols = Math.max(2, Math.round(width / 0.46))
    const rows = 3
    const cw = width / cols, ch = (head - sill - 0.068) / rows
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const along = start + cw * (col + 0.5)
      const v = e.axis === 'v'
      batch.shape('solid', batch.templates.cobogo, e.x + (v ? 0 : along), sill + 0.068 + ch * (row + 0.5),
        e.y + (v ? along : 0), cw - 0.005, ch - 0.005, 0.135, '#bb7958', v ? Math.PI / 2 : 0)
    }
    return
  }
  const base = sill + 0.069, h = head - base
  box('metal', center, 0, base, width, 0.048, 0.089, charcoal)
  box('metal', center, 0, head - 0.055, width, 0.055, 0.089, charcoal)
  // A fixed light and a narrower sliding sash have separate rebates.
  const split = start + width * (e.room.code === 'quarto' ? 0.42 : 0.63)
  const mullions = width > 1.32 ? [start + 0.023, split, start + width - 0.023] : [start + 0.023, start + width - 0.023]
  for (const along of mullions) box('metal', along, 0.004, base, 0.046, h, 0.088, charcoal)
  if (width > 1.32) {
    const sashWidth = start + width - split - 0.054
    box('metal',split + 0.047,0.036,base + 0.043,0.030,h - 0.083,0.041,'#68786c')
    box('metal',split + sashWidth / 2 + 0.041,0.036,base + 0.048,sashWidth,0.031,0.041,'#68786c')
    box('metal',split + 0.047,0.063,base + h * 0.32,0.032,0.122,0.033,bronze)
  }
  box('vidro', center, -0.014, base + 0.045, width - 0.07, h - 0.095, 0.012, '#a2ccc9')
  if (e.room.code === 'quarto' && width > 1.4) {
    // A short timber brise on the outside of the fixed panel.
    const shadeWidth = width * 0.31
    for (let i = 0; i < 5; i++) box('carvalho', start + 0.085 + i * shadeWidth / 5, -0.116, base, 0.047, h, 0.086, '#d5b995')
    for (const y of [base + 0.08, head - 0.09]) box('metal', start + shadeWidth / 2, -0.085, y, shadeWidth, 0.035, 0.037, charcoal)
  }
  // Exterior drip cap casts a narrow, directional shadow over the reveal.
  box('carvalho', center, -0.12, head + 0.01, width + 0.17, 0.07, 0.39, '#e6d0af')
}

function openDoor(batch, e, box, cut) {
  if (cut) {
    // The cut passes below the joinery. A flush threshold connects the two
    // floor finishes without leaving isolated jamb stubs on the floor.
    box('pedra', 0.5, 0, -0.012, 1, 0.016, 0.172, '#e9dcc5')
    return
  }
  const h = 1.96
  box('pedra', 0.5, 0, 0, 1, 0.021, 0.26, '#f5e5cd')
  // Mount the exterior leaf and its stops at the exterior face of the reveal.
  const stopOffset = e.outwardSwing ? -.05 : 0
  const stopDepth = e.outwardSwing ? .13 : .034
  for (const t of [0.047, 0.953]) box('carvalho', t, stopOffset, 0.019, 0.085, h, stopDepth, '#cba886')
  box('carvalho', 0.5, 0, h - 0.04, 1, 0.091, 0.21, '#d2b18c')
  box('reboco', 0.5, 0, h + 0.051, 1, WALL - h - 0.051, 0.18, paint[e.style] || roomPaint[e.room.code])
  box('solid', 0.5, 0, WALL, 1, 0.035, 0.20, '#c0b199')
  if (!e.outwardSwing) {
    retractedDoor(box, .0895, .032, 1.86, '#d7b38c')
    return
  }
  const v = e.axis === 'v'
  const rad = Math.PI * 0.478
  const along = Math.cos(rad), into = -e.inward * Math.sin(rad)
  const dx = v ? into : along, dz = v ? along : into
  const yaw = Math.atan2(-dz, dx)
  const hingeOffset = -e.inward * .093
  const hx = e.x + (v ? hingeOffset : .095), hz = e.y + (v ? .095 : hingeOffset)
  const leaf = (mat, s, n, y, w, height, depth, tint) =>
    batch.box(mat, hx + dx * s - dz * n, y, hz + dz * s + dx * n, w, height, depth, tint, yaw)
  const leafHeight = 1.86
  leaf('carvalho', 0.405, 0, 0.032, 0.81, leafHeight, 0.047, '#e4bf99')
  for (const side of [-1, 1]) {
    leaf('metal', 0.721, side * 0.034, 0.89, 0.038, 0.14, 0.024, charcoal)
    leaf('metal', 0.675, side * 0.065, 0.975, 0.12, 0.026, 0.047, bronze)
  }
  for (const y of [0.25, 1.53]) leaf('metal', 0.012, 0.026, y, 0.027, 0.09, 0.025, bronze)
}

function wall(batch, e, cut) {
  const box = wallCoordinates(batch, e)
  if (e.door) { openDoor(batch, e, box, cut); return }
  const len = e.length, mid = len / 2
  const tint = paint[e.style] || roomPaint[e.room.code] || '#e9e0cb'
  if (cut) {
    const h = e.internal ? 0.048 : 0.115
    box('reboco', mid, 0, 0, len, h, 0.17, tint)
    box('solid', mid, 0, h, len, 0.018, 0.18, '#c0b29a')
    return
  }
  const openings = []
  if (!e.internal && len >= 2.35) {
    const veranda = e.room.code === 'varanda', kitchen = e.room.code === 'cozinha'
    const sill = veranda ? 0.53 : kitchen ? 1.02 : e.room.code === 'quarto' ? 0.87 : 0.68
    if (len >= 6.8) {
      // Deliberately asymmetrical. One opening lights the main bay, with a
      // smaller clerestory across a solid pier for cabinetry or a bedhead.
      openings.push([len * 0.12, Math.min(veranda ? 3.0 : 2.72, len * 0.37), veranda, sill])
      openings.push([len * 0.67, Math.min(1.46, len * 0.20), false, kitchen ? 1.19 : 1.07])
    } else {
      const width = Math.min(kitchen ? 2.65 : 2.32, len * 0.59)
      const lead = (len - width) * (e.inward > 0 ? 0.42 : 0.58)
      openings.push([lead, width, veranda, sill])
    }
  }
  let cursor = 0
  for (const [start,width,screen,sill] of openings) {
    box('reboco',(cursor+start)/2,0,0,start-cursor,WALL,0.18,tint)
    windowBay(batch,e,box,start,width,tint,screen,sill)
    cursor=start+width
  }
  if (len > cursor) box('reboco',(cursor+len)/2,0,0,len-cursor,WALL,0.18,tint)
  box('carvalho', mid, 0.095, 0, len, 0.118, 0.047, '#d5b89c')
  box('reboco', mid, -0.092, 0, len, 0.19, 0.05, '#b4ac9a')
  if (e.internal) box('carvalho', mid, -0.098, 0, len, 0.118, 0.045, '#d5b89c')
  box('solid', mid, 0, WALL, len, 0.035, 0.20, '#c0b199')
  // Exposed columns at the end of long masonry runs, also visible in elevation.
  if (len >= 2) for (const t of [0.10, len - 0.10])
    box('reboco', t, 0, 0.008, 0.19, WALL + 0.03, 0.23, '#e4ddca')
}

/** Disposable architecture in world coordinates. Camera Q0 = (+X,+Z), Q1 = (+X,-Z). */
export function createLotArchitecture(plan, { fullWalls = false, viewQuarter = 0 } = {}) {
  const palette = createLotMaterials()
  const batch = new LotGeometry(palette.materials)
  batch.templates.cobogo = breezeBlock()
  const water = addLandscape(batch, plan)
  for (const room of plan.rooms) {
    // The thin base has its finished top exactly at zero. The outdoor floor
    // covers only the editable outdoor room, never the pond or the street.
    batch.box(floorFinish(room), room.x + room.w / 2, -0.06, room.y + room.h / 2,
      room.w, 0.06, room.h)
  }
  for (const e of wallRuns(plan)) {
    if (e.door?.exterior) {
      // Only a non-editable strip of the lot can receive a projected leaf.
      // Two furnished sides (including an editable yard) need a clear reveal,
      // independently of whether this particular saved layout is occupied.
      const [col,row] = e.inward > 0 ? e.door.before : e.door.after
      e.outwardSwing = !plan.rooms.some(r => col >= r.x && col < r.x+r.w && row >= r.y && row < r.y+r.h)
    }
    if (fullWalls || e.internal) wall(batch, e, !fullWalls)
    else {
      batch.mask = e.face
      wall(batch, e, false)
      batch.mask = -e.face
      wall(batch, e, true)
      batch.mask = 0
    }
  }
  batch.finish(viewQuarter)
  const tiles = createTileLayer(plan, palette.materials)
  const partitions = createPartitionLayer(plan, palette.materials, fullWalls, viewQuarter)
  batch.root.add(tiles.root, partitions.root)
  if (water) batch.root.add(water.root)
  let disposed = false
  return {
    root: batch.root,
    update(timeSeconds, reducedMotion = false) {
      if (!disposed) water?.update(timeSeconds, reducedMotion)
    },
    setTiles(rooms) { if (!disposed) tiles.setTiles(rooms) },
    setPartitions(rooms) { if (!disposed) partitions.setPartitions(rooms) },
    setViewQuarter(q) {
      if (!disposed) { batch.setViewQuarter(q); partitions.setViewQuarter(q) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      batch.root.removeFromParent()
      partitions.dispose()
      tiles.dispose()
      water?.dispose()
      batch.dispose()
      palette.dispose()
    },
  }
}
