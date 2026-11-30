import { group, paint as p } from './kitchenArtGeometry.js'

const garden = ['#689b4e', '#8bbb57', '#aacd6a']
const ingredients = ['alface', 'tomate', 'carne', 'pao', 'massa']
const states = ['cru', 'picado', 'cozido', 'queimado']

function leaves(add, cut) {
  for (let i = 0; i < 7; i++) {
    const a = i * 2.39996
    const radius = i === 0 ? 0 : .105
    const x = Math.sin(a) * radius, z = Math.cos(a) * radius
    if (cut) {
      add('box', garden[i % 3], x, .033 + (i % 2) * .026, z, .09, .05, .14, .12, a, -.1)
    } else {
      add('oval', garden[i % 3], x, .145 + (i === 0 ? .045 : 0), z, .19, .28, .12, .46, a)
    }
  }
}

function tomato(add, state) {
  if (state === 'picado') {
    for (const [x, z, a] of [[-.11, -.065, .3], [.09, -.065, -.25], [0, .11, .7]]) {
      add('drum', '#eb694a', x, .041, z, .156, .082, .14, 0, a)
      add('oval', '#ffbf76', x + .021, .083, z, .041, .012, .057, 0, a)
    }
  } else if (state === 'cozido') {
    add('oval', '#b64029', 0, .059, 0, .40, .118, .34)
    add('oval', '#dc5933', -.032, .084, -.006, .26, .09, .18)
  } else {
    add('oval', '#df5039', 0, .146, 0, .35, .292, .33)
    for (let i = 0; i < 3; i++) add('oval', p.moss, 0, .284, 0, .058, .025, .20, 0, i * Math.PI / 3)
    add('drum', p.pine, 0, .307, 0, .031, .055, .032, .22)
  }
}

function beef(add, cooked) {
  add('oval', cooked ? '#865033' : '#c26559', 0, .07, 0, .41, .14, .32, 0, -.22)
  if (cooked) {
    for (const x of [-.081, 0, .081]) add('oval', '#543828', x, .132, 0, .021, .015, .17, 0, -.38)
  } else {
    add('oval', '#f0bd9f', -.049, .13, -.014, .19, .021, .05, 0, -.58)
    add('oval', '#f0bd9f', .05, .123, .057, .10, .019, .035, 0, .6)
  }
}

function pasta(add, cooked) {
  if (cooked) {
    for (let i = 0; i < 5; i++) {
      const a = i * 1.38
      add('ring', i % 2 ? '#edb952' : '#ffda7c', Math.sin(a) * .046, .022 + .014 * i,
        Math.cos(a) * .046, .31 - .012 * i, .39, .18, .025, a)
    }
  } else {
    for (let i = 0; i < 7; i++) {
      add('drum', i % 2 ? '#f4cb71' : '#e4ad51', (i - 3) * .026, .021, 0,
        .028, .35, .028, Math.PI / 2, 0, (i - 3) * .046)
    }
    add('box', p.clay, 0, .027, -.015, .206, .054, .065)
  }
}

function bun(add) {
  add('oval', '#dc9950', 0, .102, 0, .39, .204, .33)
  for (const [x, z, a] of [[-.085, -.018, .6], [.08, -.035, -.5], [.026, .072, .4], [-.024, -.07, .8]]) {
    add('oval', '#fff0b3', x, .191, z, .043, .018, .018, 0, a)
  }
}

function drawIngredient(add, ing, state) {
  if (state === 'queimado') {
    add('oval', '#41312d', 0, .058, 0, .38, .116, .295)
    for (const x of [-.083, .028]) add('oval', '#74615a', x, .107, .018, .06, .029, .12, 0, -.5)
    return
  }
  if (ing === 'alface') leaves(add, state === 'picado')
  if (ing === 'tomate') tomato(add, state)
  if (ing === 'carne') beef(add, state === 'cozido')
  if (ing === 'massa') pasta(add, state === 'cozido')
  if (ing === 'pao') bun(add)
}

export function createFood(model) {
  function food(item) {
    const ing = item?.ing
    if (ingredients.includes(ing)) {
      const state = states.includes(item.estado) ? item.estado : 'cru'
      return model(ing + '-' + state, add => drawIngredient(add, ing, state), true)
    }
    if (ing !== 'prato') return group('vazio')
    const dirty = item.estado === 'sujo'
    const plate = model(dirty ? 'louça usada' : 'porcelana', add => {
      add('pot', p.cream, 0, .022, 0, .56, .044, .56)
      add('drum', p.white, 0, .043, 0, .52, .008, .52)
      add('ring', p.sage, 0, .047, 0, .50, .10, .50)
      if (dirty) {
        add('oval', p.ochre, -.046, .05, .018, .17, .012, .09, 0, -.4)
        add('oval', p.clay, .068, .05, -.051, .063, .012, .049)
      }
    })
    const toppings = (item.montado || []).filter(t => ingredients.includes(t.ing))
    const addTopping = (t, x, y, z, size) => {
      const piece = food(t)
      piece.scale.setScalar(size)
      piece.position.set(x, y, z)
      plate.add(piece)
    }
    // Stacking these shapes makes them legible at phone scale in either
    // assembly order. Other combinations fan out, including duplicate items.
    const has = ing => toppings.some(t => t.ing === ing)
    if (toppings.length === 3 && has('pao') && has('carne') && has('alface')) {
      for (const [ing, y] of [['carne', .05], ['alface', .14], ['pao', .19]]) {
        addTopping(toppings.find(t => t.ing === ing), 0, y, 0, .88)
      }
    } else if (toppings.length === 2 && has('massa') && has('tomate')) {
      addTopping(toppings.find(t => t.ing === 'massa'), 0, .05, 0, 1.05)
      addTopping(toppings.find(t => t.ing === 'tomate'), .02, .135, 0, .65)
    } else {
      toppings.forEach((t, i) => {
        const a = i * 2 * Math.PI / toppings.length
        const r = toppings.length === 1 ? 0 : .118
        addTopping(t, Math.cos(a) * r, .05, Math.sin(a) * r, r ? .61 : .91)
      })
    }
    return plate
  }
  return food
}
