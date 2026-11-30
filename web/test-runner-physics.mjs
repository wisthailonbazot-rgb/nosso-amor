import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceRunner, tickRunner, IMPULSO, PET_X } from './src/world/runnerPhysics.js'

const fresh = () => ({
  y: 0,
  vy: 0,
  noAr: false,
  distancia: 0,
  simTime: 0,
  saldo: 0,
  coisas: [],
  proxima: 1000,
  rodando: true,
  pontos: 0,
  vidas: 3,
  piscando: 0,
  abaixado: 0
})
const tick = (j) =>
  tickRunner(
    j,
    320,
    () => {},
    () => {},
    () => {
      j.rodando = false
    }
  )

test('salto e velocidade da pista têm a mesma altura, alcance e duração em 30/60/120 Hz', () => {
  function run(hz) {
    const j = { ...fresh(), vy: IMPULSO, noAr: true }
    let apex = 0,
      landing = 0
    for (let f = 1; f <= hz; f++)
      advanceRunner(j, (f * 1000) / hz, (state) => {
        const airborne = state.noAr
        tick(state)
        apex = Math.max(apex, -state.y)
        if (airborne && !state.noAr) landing = state.distancia
      })
    return { apex, landing, distance: j.distancia, onGround: j.y === 0 && !j.noAr }
  }
  const standard = run(60)
  assert.deepEqual(run(30), standard)
  assert.deepEqual(run(120), standard)
  assert.ok(standard.apex > 44 && standard.apex < 48)
  assert.equal(standard.distance, 90)
  assert.ok(standard.landing >= 43.5 && standard.landing <= 48)
  assert.equal(standard.onGround, true)
})

test('altura separa pedra, petisco e osso; o galho exige abaixar, e cada captura conta uma vez', () => {
  function cross(type, options) {
    const j = { ...fresh(), ...options, coisas: [{ tipo: type, x: PET_X + 3, pego: false }] }
    tick(j)
    tick(j)
    return [j.vidas, j.pontos]
  }
  assert.deepEqual(cross('pedra', {}), [2, 0])
  assert.deepEqual(cross('pedra', { y: -31, noAr: true }), [3, 0])
  assert.deepEqual(cross('galho', { y: -31, noAr: true }), [2, 0])
  assert.deepEqual(cross('galho', { abaixado: 15 }), [3, 0])
  assert.deepEqual(cross('petisco', {}), [3, 1])
  assert.deepEqual(cross('petisco', { y: -31, noAr: true }), [3, 0])
  assert.deepEqual(cross('ossinho', {}), [3, 0])
  assert.deepEqual(cross('ossinho', { y: -31, noAr: true }), [3, 1])
})
