import assert from 'node:assert/strict'
import test from 'node:test'
import { BALL_RADIUS, createBallGame } from './petStageBall.js'

function playToReturn(game, reduced) {
  let contact = false
  for (let frame = 0; frame < 900 && game.phase !== 'ready'; frame++) {
    game.step(1 / 60, reduced)
    contact ||= game.phase === 'touch'
    assert.ok(game.ball.y >= BALL_RADIUS - 1e-6)
  }
  assert.equal(game.phase, 'ready', 'precisa voltar mesmo junto à borda')
  assert.ok(contact, 'o lançamento exige contato antes da devolução')
}

for (const species of ['gato','cachorro','coelho','capivara','passaro','dragao']) {
  test(species + ' alcança os cantos e devolve as três bolas', () => {
    for (const reduced of [false, true]) {
      const game = createBallGame({ species, growth: 0.3 })
      game.setWidth(0.8)
      for (const [i, target] of [{x:1.48,z:1.23},{x:-1.48,z:-2},{x:0,z:1.12}].entries()) {
        assert.ok(game.launch(target, 0.9, reduced))
        assert.equal(game.returns, i)
        playToReturn(game, reduced)
        assert.equal(game.returns, i+1)
      }
      assert.equal(game.preset(true, reduced), false)
    }
  })
}

test('pausa congela a bola e o animal; bloqueio de confirmação impede outro lançamento', () => {
  const game = createBallGame({ species:'gato' })
  game.preset(true, false)
  game.step(.16, false)
  game.pause(true)
  const before = JSON.stringify([game.ball,game.body,game.time])
  game.step(.2,false)
  assert.equal(JSON.stringify([game.ball,game.body,game.time]),before)
  game.pause(false)
  playToReturn(game,false)
  game.lock(true)
  assert.equal(game.preset(false,false),false)
  game.lock(false)
  assert.ok(game.preset(false,false))
})

test('confirmar no outro aparelho encerra o mesmo ordinal que estava em voo', () => {
  const game = createBallGame({ species:'capivara' },{ returns:1 })
  game.preset(true,true)
  game.step(.12,true)
  game.acceptReturns(2)
  game.acceptReturns(1)
  assert.equal(game.phase,'ready')
  assert.equal(game.returns,2)
  assert.ok(game.preset(false,true))
  playToReturn(game,true)
  assert.equal(game.returns,3)
})
