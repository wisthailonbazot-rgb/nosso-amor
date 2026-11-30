// Geometria única para piso, paredes, portas, toque e navegação.
export const cellKey = (x, y) => `${x}:${y}`
export const edgeKey = (a, b) => [cellKey(...a), cellKey(...b)].sort().join('|')

export function roomCorners(room,inset=0) {
  const x=room.x+inset,z=room.y+inset,right=room.x+room.w-inset,front=room.y+room.h-inset
  return [[x,z],[right,z],[right,front],[x,front]]
}

export function buildHousePlan(source, sourceDoors = []) {
  const yard = source.find((r) => r.outdoor && r.unlocked)
  const rooms = source.filter((r) => r.unlocked).map((r) => ({ ...r }))
  const byCode = new Map(rooms.map((r) => [r.code, r]))
  // O lote é maior que a casa: há jardim nas quatro laterais e rua na frente.
  // Cômodos continuam usando as coordenadas persistidas, sem offset secreto.
  const cols = Math.max(32, ...rooms.map((r) => r.x + r.w + 4))
  const rows = Math.max(32, ...rooms.map((r) => r.y + r.h + 6))
  const cells = new Map()
  const occupied = new Set()
  const interiorWalls = new Set()
  // Primeiro a paisagem; cômodos internos substituem a grama onde há casa.
  if (yard) for(let y=0;y<rows-4;y++)for(let x=0;x<cols;x++) cells.set(cellKey(x,y),yard.code)
  for (const room of [...rooms].sort((a,b)=>Number(b.outdoor)-Number(a.outdoor))) {
    for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) cells.set(cellKey(x, y), room.code)
    for (const wall of room.partitions || []) {
      if (wall.kind === 'door') continue
      const x=room.x+wall.col, y=room.y+wall.row
      interiorWalls.add(edgeKey(wall.axis==='v' ? [x-1,y] : [x,y-1], [x,y]))
    }
    for (const item of [...(room.items || []), ...(room.mess || []).map((m) => ({ ...m, w: 1, d: 1 }))]) {
      for (let y = 0; y < item.d; y++) for (let x = 0; x < item.w; x++) occupied.add(cellKey(room.x + item.col + x, room.y + item.row + y))
    }
  }
  const doors = sourceDoors.filter((d) => byCode.has(d.a) && byCode.has(d.b)).map((d) => ({...d,exterior:[d.a,d.b].includes(yard?.code)}))
  for (const door of doors) {
    door.before = door.axis === 'v' ? [door.x - 1, door.y] : [door.x, door.y - 1]
    door.after = [door.x, door.y]
    door.key = edgeKey(door.before, door.after)
  }
  const portals = new Map(doors.map((d) => [d.key, d]))
  const edges = new Map()
  for (const room of rooms.filter((r) => !r.outdoor)) {
    const add = (axis, x, y, negative) => {
      const before = axis === 'v' ? [x - 1, y] : [x, y - 1]
      const after = [x, y]
      const key = edgeKey(before, after)
      if (edges.has(key)) return
      const otherCode = cells.get(cellKey(...(negative ? before : after)))
      const internal = otherCode && !byCode.get(otherCode)?.outdoor
      edges.set(key, { key, axis, x, y, internal, style: room.wall, door: portals.get(key),
        // Cutaway: só as paredes de trás permanecem altas. As da frente e
        // divisórias viram rodapé espesso, jamais um painel caído sobre o piso.
        height: negative && !internal ? 2.4 : 0,
      })
    }
    for (let y = room.y; y < room.y + room.h; y++) { add('v', room.x, y, true); add('v', room.x + room.w, y, false) }
    for (let x = room.x; x < room.x + room.w; x++) { add('h', x, room.y, true); add('h', x, room.y + room.h, false) }
  }
  // The ornamental pond is outside the editable yard. Land pets walk around its bank.
  if (yard) for (let y=5;y<9;y++) for (let x=1;x<5;x++) {
    if (cells.get(cellKey(x,y)) === yard.code && (x<yard.x || x>=yard.x+yard.w || y<yard.y || y>=yard.y+yard.h))
      occupied.add(cellKey(x,y))
  }
  return { rooms, byCode, cells, occupied, doors, edges: [...edges.values()], portals, interiorWalls,
    cols, rows,
  }
}

export function roomDoorCells(source, sourceDoors, code) {
  const room=source.find((r)=>r.code===code)
  if(!room)return new Set()
  const inside=([x,y])=>x>=room.x&&x<room.x+room.w&&y>=room.y&&y<room.y+room.h
  const cells=new Set()
  for(const d of sourceDoors.filter((d)=>d.a===code||d.b===code)) {
    const before=d.axis==='v'?[d.x-1,d.y]:[d.x,d.y-1], after=[d.x,d.y]
    for(const cell of [before,after])if(inside(cell))cells.add(cellKey(cell[0]-room.x,cell[1]-room.y))
  }
  return cells
}

export function canStep(plan, a, b) {
  if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1) return false
  const ca = plan.cells.get(cellKey(...a)), cb = plan.cells.get(cellKey(...b))
  const edge=edgeKey(a,b)
  return !!ca && !!cb && !plan.occupied.has(cellKey(...b)) && !plan.interiorWalls?.has(edge) && (ca === cb || plan.portals.has(edge))
}

export function findPath(plan, start, target, avoid) {
  const end = cellKey(...target), startKey = cellKey(...start)
  if (!plan.cells.has(startKey) || !plan.cells.has(end) || plan.occupied.has(end) || avoid?.has(end)) return []
  const queue = [start], parents = new Map([[startKey, null]])
  for (let i = 0; i < queue.length; i++) {
    const a = queue[i], key = cellKey(...a)
    if (key === end) {
      const path = []; let at = a
      while (at) { path.push(at); at = parents.get(cellKey(...at)) }
      return path.reverse()
    }
    for (const b of [[a[0]+1,a[1]], [a[0]-1,a[1]], [a[0],a[1]+1], [a[0],a[1]-1]]) {
      const k = cellKey(...b)
      if (!parents.has(k) && !avoid?.has(k) && canStep(plan, a, b)) { parents.set(k, a); queue.push(b) }
    }
  }
  return []
}

export function freeCell(plan, code, avoid) {
  const room = plan.byCode.get(code) || plan.rooms[0]
  if (!room) return null
  const center = [room.x + (room.w - 1)/2, room.y + (room.h - 1)/2]
  let best = null, dist = Infinity
  for (let y=room.y; y<room.y+room.h; y++) for (let x=room.x; x<room.x+room.w; x++) {
    const key=cellKey(x,y)
    if (plan.cells.get(key)!==room.code || plan.occupied.has(key) || avoid?.has(key)) continue
    const d = Math.abs(x-center[0])+Math.abs(y-center[1])
    if (d<dist) { best=[x,y]; dist=d }
  }
  return best
}
