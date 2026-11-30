import { group, paint as p } from './kitchenArtGeometry.js'

const top = .84
const stock = ['alface', 'tomate', 'carne', 'pao', 'massa']

function cabinet(add, color) {
  add('box', p.ink, 0, .047, 0, .76, .094, .72)
  add('box', color, 0, .43, 0, .85, .686, .84)
  for (const x of [-.205, .205]) {
    add('box', color, x, .43, .426, .385, .575, .024)
    add('box', p.brass, x * .46, .615, .443, .088, .029, .019)
  }
}

function bench(add, board) {
  for (const x of [-.35, .35]) for (const z of [-.35, .35]) {
    add('box', p.oak, x, .40, z, .105, .80, .105)
  }
  add('box', p.wood, 0, .21, 0, .80, .07, .80)
  add('box', p.oak, 0, .691, 0, .84, .15, .84)
  add('box', board ? p.sage : p.honey, 0, .785, 0, .91, board ? .07 : .11, .91)
  if (board) {
    add('box', p.honey, 0, .83, 0, .69, .02, .58)
    for (const x of [-.19, .073, .188]) add('box', p.wood, x, .8405, .009, .008, .001, .54)
    // Cleaver on the rear edge; leave room in front for the diced item.
    add('box', p.steel, -.13, .923, -.302, .245, .165, .024, 0, 0, -.11, true)
    add('box', p.oak, .068, .979, -.302, .166, .047, .047, 0, 0, -.11)
  } else {
    add('box', p.cream, -.22, .54, .417, .22, .31, .027)
    for (const x of [-.28, -.25]) add('box', p.clay, x, .54, .435, .013, .31, .009)
  }
}

function cooker(add) {
  cabinet(add, p.clay)
  add('box', p.ink, 0, .745, 0, .91, .072, .91)
  add('box', p.ink, 0, .39, .441, .61, .31, .026)
  add('box', '#53635e', 0, .393, .454, .51, .205, .002)
  add('box', p.steel, 0, .57, .443, .61, .036, .024, 0, 0, 0, true)
  for (const x of [-.24, 0, .24]) add('drum', p.brass, x, .677, .431, .078, .041, .078, Math.PI / 2)
  // Recess the cooking vessel: the centre of its base is the item plane.
  add('drum', p.ink, 0, .80, 0, .66, .08, .66)
  add('tube', p.steel, 0, .844, 0, .61, .126, .61, 0, 0, 0, true)
  add('inside', p.pewter, 0, .868, 0, .582, .078, .582, 0, 0, 0, true)
  add('ring', p.steel, 0, .905, 0, .616, .19, .616, 0, 0, 0, true)
  for (const x of [-.355, .355]) add('ring', p.ink, x, .877, 0, .16, .3, .196)
}

function sink(add) {
  cabinet(add, p.sage)
  add('box', p.water, 0, .777, 0, .61, .012, .56)
  for (const x of [-.375, .375]) add('box', p.steel, x, .804, 0, .16, .072, .91, 0, 0, 0, true)
  for (const z of [-.366, .366]) add('box', p.steel, 0, .804, z, .60, .072, .178, 0, 0, 0, true)
  add('drum', p.pewter, 0, .784, 0, .094, .006, .094)
  add('drum', p.steel, 0, .965, -.359, .043, .25, .043, 0, 0, 0, true)
  add('drum', p.steel, 0, 1.07, -.268, .044, .22, .044, Math.PI / 2, 0, 0, true)
  add('drum', p.steel, 0, 1.045, -.166, .045, .068, .045, 0, 0, 0, true)
  for (const x of [-.13, .13]) add('pot', p.brass, x, .874, -.35, .074, .067, .074)
}

function cupboard(add) {
  cabinet(add, p.moss)
  add('box', p.wood, 0, .804, 0, .91, .072, .91)
  // Shallow lip and slatted back of the market crate.
  add('box', p.honey, 0, .891, .348, .80, .102, .048)
  for (const x of [-.377, .377]) add('box', p.wood, x, .932, 0, .052, .184, .70)
  for (const y of [.911, 1.036]) add('box', p.honey, 0, y, -.333, .77, .096, .046)
}

function plates(add) {
  for (const x of [-.366, .366]) add('box', p.moss, x, .4, 0, .102, .80, .80)
  add('box', p.wood, 0, .226, 0, .80, .065, .77)
  add('box', p.sage, 0, .555, -.335, .76, .48, .073)
  add('box', p.cream, 0, .803, 0, .91, .074, .91)
  for (const x of [-.302, .302]) add('drum', p.wood, x, .928, -.09, .043, .176, .043)
}

function pass(add) {
  cabinet(add, p.ochre)
  add('box', p.cream, 0, .805, 0, .91, .070, .91)
  // Striped fascia and service bell at the edge of the pass.
  for (let i = 0; i < 7; i++) add('box', i % 2 ? p.cream : p.clay, (i - 3) * .119, .731, .434, .119, .093, .032)
  add('drum', p.ink, .275, .86, -.235, .22, .04, .22)
  add('oval', p.brass, .275, .889, -.235, .195, .113, .195, 0, 0, 0, true)
  add('drum', p.brass, .275, .952, -.235, .051, .033, .051)
}

function bin(add) {
  add('box', p.pewter, 0, .035, 0, .91, .07, .91)
  add('pot', p.moss, 0, .372, 0, .745, .604, .745)
  add('drum', p.ink, 0, .677, 0, .738, .012, .738)
  add('tube', p.moss, 0, .745, 0, .745, .149, .745)
  add('inside', p.ink, 0, .753, 0, .728, .170, .728)
  for (let i = 0; i < 12; i++) {
    const a = 2 * Math.PI * i / 12
    add('box', p.sage, Math.sin(a) * .345, .45, Math.cos(a) * .345, .034, .54, .023, .09, a)
  }
  add('ring', p.pewter, 0, .836, 0, .812, .34, .812, 0, 0, 0, true)
  add('box', p.steel, 0, .107, .355, .19, .056, .17, 0, 0, 0, true)
}

const bodies = {
  bancada: add => bench(add, false), tabua: add => bench(add, true),
  panela: cooker, pia: sink, pratos: plates, d: cupboard, entrega: pass, lixo: bin,
}

export function createStation(model, food, e) {
  const type = e.tipo
  const root = group(type)
  root.add(model('estação-' + type, bodies[type] || bodies.bancada))
  root.userData.foodHeight = top
  root.userData.labelHeight = ({ pia: 1.17, tabua: 1.12, d: 1.24, pratos: 1.12 })[type] ?? 1.04
  if (type === 'd' && stock.includes(e.ing)) {
    for (const [x, z, a] of [[-.193, .064, .18], [.151, .09, -.31], [.012, -.136, .51]]) {
      const item = food({ ing: e.ing, estado: 'cru' })
      item.scale.setScalar(.80)
      item.position.set(x, top, z)
      item.rotation.y = a
      root.add(item)
    }
  }
  if (type === 'pia' || type === 'pratos') {
    const stack = group('pilha', 0, top, 0)
    root.add(stack)
    root.userData.setPlates = count => {
      const n = Math.max(0, Math.min(3, Math.trunc(count) || 0))
      while (stack.children.length < n) {
        const dish = food({ ing: 'prato', estado: type === 'pia' ? 'sujo' : 'limpo' })
        dish.position.y = stack.children.length * .036
        dish.rotation.y = stack.children.length * 1.8
        stack.add(dish)
      }
      stack.children.forEach((dish, i) => { dish.visible = i < n })
    }
    root.userData.setPlates(type === 'pia' ? e.sujos : 0)
  }
  return root
}
