import assert from 'node:assert/strict'
import test from 'node:test'
import { createGardenResolution } from './src/world/petStageResolution.js'

test('o rosto usa a resolução física dentro do orçamento de pixels', () => {
  const quality = createGardenResolution()
  const ratio = () => quality.ratio(375, 347, 2.625)
  assert.equal(ratio(), 1.65)
  assert.equal(quality.update(true, 0, ratio()), true)
  for (let i = 0; i < 240; i++) quality.update(true, 33.33, ratio())
  assert.equal(ratio(), 2.625)
  assert.ok(quality.ratio(1500, 1000, 3) ** 2 * 1500000 <= 1250001)
  quality.update(false, 33.33, ratio())
  assert.equal(ratio(), 1.65)
  assert.equal(quality.ratio(320, 300, 1), 1)
})

test('atraso isolado mantém o detalhe e lentidão sustentada reduz a resolução', () => {
  const quality = createGardenResolution()
  const ratio = () => quality.ratio(375, 347, 2.625)
  quality.update(true, 33.33, ratio())
  quality.update(true, 100, ratio())
  for (let i = 0; i < 10; i++) quality.update(true, 33.33, ratio())
  assert.equal(ratio(), 2.625)
  for (let i = 0; i < 8; i++) quality.update(true, 55, ratio())
  assert.ok(ratio() < 2.625)
  for (let i = 0; i < 100; i++) quality.update(true, 80, ratio())
  assert.equal(ratio(), 1.65)
})
