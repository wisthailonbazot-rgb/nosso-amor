import assert from 'node:assert/strict'
import {FURNITURE_SIZES} from '../../src/render/furnitureSizes.js'

const furnishings = {
  sala: 'sofa coffee_table armchair rug tv speaker shelf lamp frame',
  quarto: 'bed wardrobe nightstand dresser mirror clock floor_cushion vanity petbed',
  cozinha: 'fridge stove dining_table chair chair washer microwave vase flowers',
  varanda: 'bench table stool chair desk bookcase_narrow lamp aquarium',
  quintal: 'pool tree picnic_table garden gardenstool hammock swing petbowl birdhouse',
}

// Populate an isolated API response. Keep dimensions and walkable cells from the real lot.
export function fillTestLot(house, {sala = furnishings.sala} = {}) {
  let id = 0
  for (const room of house.rooms) {
    room.unlocked = true
    const used = new Set()
    const shapes = room.code === 'sala' ? sala : furnishings[room.code]
    room.items = shapes.split(' ').map(shape => {
      const [w, d] = FURNITURE_SIZES[shape]
      for (let row = 0; row <= room.h - d; row++) {
        for (let col = 0; col <= room.w - w; col++) {
          const cells = Array.from({length: w * d}, (_, i) =>
            (row + Math.floor(i / w)) * room.w + col + i % w)
          if (cells.some(cell => used.has(cell))) continue
          cells.forEach(cell => used.add(cell))
          return {id: ++id, code: 'fixture_' + shape, shape, w, d, col, row, dir: 0}
        }
      }
      throw Error('Sem espaço para ' + shape + ' em ' + room.code)
    })
  }
  assert.equal(id, 44)
}
