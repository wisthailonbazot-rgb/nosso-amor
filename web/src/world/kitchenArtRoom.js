import { Vector3 } from 'three'
import { group, paint as p } from './kitchenArtGeometry.js'

function floor(add, w, h) {
  const cx = (w - 1) / 2, cz = (h - 1) / 2
  add('box', p.oak, cx, -.122, cz, w + .22, .136, h + .22)
  add('box', p.grout, cx, -.045, cz, w + .07, .058, h + .07)
  const shades = [p.tile, '#eed6b3', '#f1d9b9', '#efdbba']
  for (let x = 0; x < w; x++) for (let z = 0; z < h; z++) {
    add('box', shades[(x * 3 + z) % 4], x, -.012, z, .985, .024, .985)
    if (x + 1 < w && z + 1 < h) {
      // Terracotta cabochons lie flush in the joints between four tiles.
      add('box', p.clay, x + .5, -.002, z + .5, .135, .006, .135, 0, Math.PI / 4)
    }
  }
}

function herbs(add, x, y, z, size) {
  add('pot', p.clay, x, y + .115 * size, z, .30 * size, .23 * size, .29 * size)
  add('drum', p.ochre, x, y + .22 * size, z, .31 * size, .055 * size, .31 * size)
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4
    add('oval', i % 2 ? p.moss : '#83995b', x + Math.sin(a) * .081 * size,
      y + (.34 + .025 * (i % 3)) * size, z + Math.cos(a) * .081 * size,
      .116 * size, .33 * size, .095 * size, .57, a)
  }
}

function backWall(add, w) {
  const cx = (w - 1) / 2, z = -.62
  add('box', '#e8bd97', cx, 1.07, z, w + .12, 2.14, .12)
  add('box', p.clay, cx, 2.13, z, w + .18, .073, .15)
  const tiles = Math.max(2, w * 2)
  for (let i = 0; i < tiles; i++) for (let row = 0; row < 3; row++) {
    add('box', (row + i) % 3 ? p.sage : '#a1b59a', -.5 + (i + .5) * w / tiles,
      .185 + row * .345, -.547, w / tiles - .017, .328, .035)
  }
  add('box', p.moss, cx, 1.075, -.543, w + .09, .048, .06)

  // A deep casement and a canvas valance frame the distant orchard.
  const x = cx + w * .075, ww = Math.min(2.32, w * .74), y = 1.61
  add('box', p.oak, x, y, -.53, ww, .90, .105)
  add('box', '#b7d5cd', x, y, -.469, ww * .934, .797, .024)
  add('oval', '#fff1ac', x + ww * .29, 1.78, -.447, ww * .064, .144, .023)
  for (const [offset, level, width, height, tint] of [
    [-.18, 1.416, .56, .27, '#92aa85'], [.17, 1.394, .56, .23, '#718f77'],
  ]) add('oval', tint, x + ww * offset, level, -.449, ww * width, height, .035)
  add('box', p.honey, x, y, -.428, .036, .81, .038)
  add('box', p.honey, x, y + .095, -.427, ww * .94, .036, .041)
  add('box', p.wood, x, 1.158, -.448, ww + .07, .079, .25)
  for (let i = 0; i < 9; i++) {
    const stripe = i % 2 ? p.cream : p.clay
    const sx = x + (i - 4) * ww / 9
    add('box', stripe, sx, 2.07, -.437, ww / 9, .044, .27, .22)
    add('oval', stripe, sx, 2.018, -.308, ww / 9, .117, .048)
  }
  herbs(add, x - ww * .34, 1.198, -.40, Math.min(.67, ww * .52))
}

function sideWall(add, h) {
  const cz = (h - 1) / 2
  add('box', p.sage, -.62, .615, cz, .12, 1.23, h + .10)
  add('box', p.honey, -.62, 1.24, cz, .166, .075, h + .14)
  const boards = h * 3
  for (let i = 0; i < boards; i++) {
    add('box', '#7e9980', -.551, .53, -.5 + (i + .5) / 3, .024, .98, .022)
  }
  add('box', p.moss, -.546, .99, cz, .05, .09, h + .06)
}

export function createRoom(model, w, h) {
  const room = group('bistrô')
  const back = model('parede-fundo-' + w, add => backWall(add, w))
  const side = model('parede-esquerda-' + h, add => sideWall(add, h))
  room.add(model('ladrilhos-' + w + 'x' + h, add => floor(add, w, h)), back, side)
  const local = new Vector3()
  room.userData.setView = cameraPosition => {
    room.worldToLocal(local.copy(cameraPosition))
    back.visible = local.z >= -.5
    side.visible = local.x >= -.5
  }
  return room
}
