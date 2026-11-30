export const edgeKey = ({axis,col,row}) => `${axis}:${col}:${row}`

export function internalEdge(room, tile, axis) {
  return tile?.roomCode === room.code && Number.isInteger(tile.col) && Number.isInteger(tile.row)
    && tile.col >= (axis === 'v' ? 1 : 0) && tile.col < room.w
    && tile.row >= (axis === 'h' ? 1 : 0) && tile.row < room.h
}

export function tracePartitions(original, tool, start, end) {
  const map = new Map(original.map(p => [edgeKey(p),p]))
  const along = tool.axis === 'v' ? 'row' : 'col'
  let changed = false
  for (let i=Math.min(start[along],end[along]); i<=Math.max(start[along],end[along]); i++) {
    const edge = {axis:tool.axis, col:start.col, row:start.row, [along]:i, kind:tool.kind}
    if (tool.height === 'half') edge.height = 'half'
    const key = edgeKey(edge), old = map.get(key)
    if (tool.kind === 'erase') {
      if (map.delete(key)) changed = true
    } else if (old?.kind !== tool.kind || (old.height || 'full') !== tool.height) {
      map.set(key,edge)
      changed = true
    }
  }
  return changed ? [...map.values()] : original
}

export function cutsItem(part, item) {
  const {col,row,w,d} = item
  return part.axis === 'v'
    ? part.col > col && part.col < col+w && part.row >= row && part.row < row+d
    : part.row > row && part.row < row+d && part.col >= col && part.col < col+w
}

// Os pontos de entrada incluem portas externas e somente vizinhos abertos.
// Comparamos com o mesmo arranjo de móveis antes de erguer as divisórias.
export function partitionIssue(room, entrances) {
  if (!room?.partitions?.length) return ''
  const blocked = new Set()
  for (const p of room.partitions) {
    if (room.items.some(item => cutsItem(p,item)))
      return `A divisória na coluna ${p.col+1}, linha ${p.row+1} corta um móvel.`
    if (p.kind !== 'door') blocked.add(edgeKey(p))
  }
  const occupied = new Map()
  for (const item of room.items)
    for (let x=item.col; x<item.col+item.w; x++)
      for (let y=item.row; y<item.row+item.d; y++) occupied.set(x+':'+y,item)
  const starts = [...entrances].map(key => key.split(':').map(Number))
  if (!starts.length) {
    for (let x=0; x<room.w && !starts.length; x++)
      for (let y=0; y<room.h; y++)
        if (!occupied.has(x+':'+y)) {starts.push([x,y]); break}
  }
  function reachable(barriers) {
    const floor = new Set(), items = new Set(), pending = [...starts]
    while (pending.length) {
      const [col,row] = pending.pop(), key = col+':'+row
      if (floor.has(key)) continue
      floor.add(key)
      for (const [dx,dy] of [[0,1],[0,-1],[1,0],[-1,0]]) {
        const x=col+dx, y=row+dy
        if (x<0 || y<0 || x>=room.w || y>=room.h) continue
        const edge = {axis:dx ? 'v' : 'h', col:Math.max(col,x), row:Math.max(row,y)}
        if (barriers.has(edgeKey(edge))) continue
        const item = occupied.get(x+':'+y)
        if (item) items.add(item)
        else if (!floor.has(x+':'+y)) pending.push([x,y])
      }
    }
    return {floor,items}
  }
  const before = reachable(new Set()), after = reachable(blocked)
  for (let y=0; y<room.h; y++) for (let x=0; x<room.w; x++) {
    const key=x+':'+y
    if (before.floor.has(key) && !after.floor.has(key))
      return `A coluna ${x+1}, linha ${y+1} ficaria sem acesso. Abra uma porta ou deixe uma passagem.`
  }
  for (const item of before.items) if (!after.items.has(item))
    return `O móvel na coluna ${item.col+1}, linha ${item.row+1} ficaria sem acesso. Deixe uma lateral livre.`
  return ''
}
