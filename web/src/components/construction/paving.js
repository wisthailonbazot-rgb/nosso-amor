const key = ({col, row}) => col + ':' + row

export function isRoomCell(room, tile) {
  return tile?.roomCode === room.code && Number.isInteger(tile.col) && Number.isInteger(tile.row)
    && tile.col >= 0 && tile.col < room.w && tile.row >= 0 && tile.row < room.h
}

export function startStroke(room, tile, material, shape) {
  return {
    origin: tile, last: tile, material, shape,
    original: new Map(room.tiles.map(t => [key(t), t])),
    cells: new Map(room.tiles.map(t => [key(t), t])),
  }
}

export function extendStroke(stroke, tile) {
  const {cells, material, origin, last} = stroke
  function paint(col, row) {
    const id = key({col, row})
    if (material === null) cells.delete(id)
    else cells.set(id, {col, row, material})
  }
  if (stroke.shape === 'area') {
    cells.clear()
    for (const [id, t] of stroke.original) cells.set(id, t)
    for (let row = Math.min(origin.row, tile.row); row <= Math.max(origin.row, tile.row); row++)
      for (let col = Math.min(origin.col, tile.col); col <= Math.max(origin.col, tile.col); col++)
        paint(col, row)
  } else {
    // Ponteiros rápidos podem saltar várias células entre dois eventos.
    const dx = tile.col - last.col, dy = tile.row - last.row
    const length = Math.max(1, Math.abs(dx), Math.abs(dy))
    for (let step = 0; step <= length; step++)
      paint(last.col + Math.round(dx * step / length), last.row + Math.round(dy * step / length))
  }
  stroke.last = tile
  return [...cells.values()]
}

export function strokeChanged({cells, original}) {
  if (cells.size !== original.size) return true
  for (const [id, tile] of cells)
    if (original.get(id)?.material !== tile.material) return true
  return false
}
