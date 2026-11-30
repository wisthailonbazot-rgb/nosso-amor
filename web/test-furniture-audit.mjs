import assert from 'node:assert/strict'

import { auditarTudo, caixasDe } from './src/render/furnitureAudit.js'
import { SHAPES, drawItem, retanguloGirado } from './src/render/furniture.js'
import { FURNITURE_SIZES } from './src/render/furnitureSizes.js'

assert.equal(Object.keys(SHAPES).length, 61, 'a bancada precisa cobrir os 61 desenhos')
assert.deepEqual(
  new Set(Object.keys(FURNITURE_SIZES)),
  new Set(Object.keys(SHAPES)),
  'todo desenho precisa ser auditado no tamanho em que é vendido',
)

const sizes = Object.fromEntries(
  Object.entries(FURNITURE_SIZES).map(([name, [w, d]]) => [name, { w, d }]),
)
const overlaps = auditarTudo(sizes)
assert.deepEqual(overlaps, [], `peças enterradas: ${JSON.stringify(overlaps)}`)

// A auditoria antiga só chamava cada forma em 0°. Isso deixava passar justamente
// a regressão relatada: o objeto bom parado e quebrado depois de tocar em Girar.
// Agora os blocos dos objetos atravessam a mesma transformação do desenho nas
// quatro direções, e nenhum pode fugir materialmente da célula que bloqueia.
for (const [name, [intrinsicW, intrinsicD]] of Object.entries(FURNITURE_SIZES)) {
  const boxes = caixasDe(name, { w: intrinsicW, d: intrinsicD })
  for (let dir = 0; dir < 4; dir++) {
    const w = dir % 2 ? intrinsicD : intrinsicW
    const d = dir % 2 ? intrinsicW : intrinsicD
    for (const [index, box] of boxes.entries()) {
      const turned = retanguloGirado(
        { col: 0, row: 0, w, d, dir },
        box.lx, box.ly, box.lw, box.ld,
      )
      // Puxadores, botões e a curva da rede passam alguns centésimos da base de
      // propósito. Mais de 0,20 célula já é peça desenhada fora do móvel.
      const margin = 0.2
      assert.ok(
        turned.col >= -margin && turned.row >= -margin &&
          turned.col + turned.w <= w + margin && turned.row + turned.d <= d + margin,
        `${name} ${dir * 90}°: bloco ${index} saiu da área ${w}x${d}`,
      )
    }
    const whole = retanguloGirado({ col: 0, row: 0, w, d, dir }, 0, 0, intrinsicW, intrinsicD)
    assert.ok(Math.abs(whole.w - w) < 1e-9 && Math.abs(whole.d - d) < 1e-9,
      `${name} ${dir * 90}°: a rotação não ocupa ${w}x${d}`)
  }
}

// As duas travessas de uma ponta precisam coincidir em largura, altura e
// posição com as da próxima peça, inclusive quando a cerca vira um canto.
const fenceEnds = {
  rail_fence: ['EW', 'NS', 'EW', 'NS'],
  fence_corner: ['SW', 'NW', 'EN', 'ES'],
}
const round = value => Math.round(value * 1000) / 1000
for (const name of ['rail_fence', 'fence_corner', 'slat_divider', 'garden_arch', 'lavender_planter']) {
  const intrinsic = sizes[name]
  const boxes = caixasDe(name, intrinsic)
  assert.ok(boxes.length > 1, `${name}: desenho composto ausente`)
  for (let dir = 0; dir < 4; dir++) {
    const w = dir % 2 ? intrinsic.d : intrinsic.w
    const d = dir % 2 ? intrinsic.w : intrinsic.d
    const item = { col: 0, row: 0, shape: name, w, d, dir }
    const faces = []
    const details = []
    const painter = {
      fillPoly: points => faces.push(points), strokePoly() {},
      line: (x1, y1, x2, y2) => details.push([x1, y1], [x2, y2]),
      rect: (x, y, width, height) => details.push([x, y], [x + width, y + height]),
    }
    assert.ok(drawItem(painter, item, { x: 0, y: 24 }, 0))
    assert.equal(faces.length, 1 + 3 * boxes.length, `${name}: sombra e três faces por bloco`)
    const points = [...faces.flat(), ...details]
    assert.ok(points.flat().every(Number.isFinite))
    if (dir === 0) {
      assert.ok(points.every(([, y]) => y >= 0), `${name}: cortado no topo da miniatura da loja`)
    }

    const ends = { E: [], N: [], S: [], W: [] }
    for (const { lx, ly, lw, ld, z, h } of boxes) {
      const turned = retanguloGirado(item, lx, ly, lw, ld)
      const x1 = round(turned.col), x2 = round(turned.col + turned.w)
      const y1 = round(turned.row), y2 = round(turned.row + turned.d)
      assert.ok(x1 >= 0 && x2 <= w && y1 >= 0 && y2 <= d, `${name} ${dir}: fora da célula`)
      if (!fenceEnds[name]) continue
      if (x1 === 0) ends.W.push([y1, y2, z, h])
      if (x2 === w) ends.E.push([y1, y2, z, h])
      if (y1 === 0) ends.N.push([x1, x2, z, h])
      if (y2 === d) ends.S.push([x1, x2, z, h])
    }
    if (fenceEnds[name]) {
      for (const [side, sections] of Object.entries(ends)) {
        const open = fenceEnds[name][dir].includes(side)
        assert.deepEqual(sections, open ? [[.45, .55, .24, .09], [.45, .55, .47, .09]] : [],
          `${name} ${dir * 90}°: encaixe na face ${side}`)
      }
    }
  }
}

console.log(`móveis: ${Object.keys(SHAPES).length} desenhos × 4 rotações; encaixes modulares conferidos`)
