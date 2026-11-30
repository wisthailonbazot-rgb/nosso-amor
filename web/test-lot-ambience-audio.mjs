// node --test test-lot-ambience-audio.mjs (ROOM_AUDIO_BROWSER=webkit para WebKit)
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { browserFixture } from './tests/browser-fixture.mjs'

const engine = process.env.ROOM_AUDIO_BROWSER || 'chrome'
const entry = `
  import { createRoomAmbience } from './src/world/lotAmbienceAudio.js'
  import { definirMudo } from './src/jogoAudio.js'
  import { installSounds, audioCtx } from './src/sound.js'
  installSounds()
  window.armedChanges = []
  window.room = createRoomAmbience(armed => armedChanges.push(armed))
  Object.assign(window, { createRoomAmbience, definirMudo, audioCtx })
  document.querySelector('#switch').onclick = event => {
    window.lastEvent = event
    window.unlocked = room.unlock(event)
  }
`

test('Ambiência de um único cômodo em ' + engine, async t => {
  const files = await browserFixture({ stdin: { contents: entry, resolveDir: import.meta.dirname } })
  const requests = []
  let failWater = false
  for (const name of ['silencio', 'fonte', 'vitrola']) {
    const url = '/sons/ambiente/' + name + '.mp3'
    files.set(url, { body: await readFile(new URL('./public' + url, import.meta.url)), contentType: 'audio/mpeg' })
  }
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<button id="switch">Interruptor</button><script type="module" src="/fixture.js"></script>')
      return
    }
    const file = files.get(req.url)
    if (!file) { res.writeHead(404).end(); return }
    if (req.url.startsWith('/sons/ambiente/')) requests.push(req.url)
    if (failWater && req.url.endsWith('/fonte.mp3')) {
      res.writeHead(503, { 'Cache-Control': 'no-store' }).end()
      return
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
    const from = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), file.body.length - 1) : file.body.length - 1
    const headers = { 'Content-Type': file.contentType, 'Accept-Ranges': 'bytes', 'Content-Length': end - from + 1,
      'Cache-Control': 'no-store' }
    if (range) headers['Content-Range'] = 'bytes ' + from + '-' + end + '/' + file.body.length
    res.writeHead(range ? 206 : 200, headers).end(file.body.subarray(from, end + 1))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  // Observa as fontes reais. Conta somente os loops da sala, excluindo bipes e o silêncio de liberação.
  await page.addInitScript(() => {
    window.activeTracks = new Map()
    window.starts = []
    const source = window.AudioBufferSourceNode?.prototype
    if (source) {
      const start = source.start, stop = source.stop
      source.start = function (...args) {
        const result = start.apply(this, args)
        if (this.loop) {
          const name = this.buffer.duration > 20 ? 'music' : 'water'
          activeTracks.set(this, name)
          starts.push(name)
        }
        return result
      }
      source.stop = function (...args) { activeTracks.delete(this); return stop.apply(this, args) }
    }
    const media = HTMLMediaElement.prototype
    const play = media.play, pause = media.pause
    media.play = function () {
      const url = this.src
      const result = play.call(this)
      if (this.loop) {
        result.then(() => {
          if (this.paused || this.src !== url) return
          const name = url.includes('vitrola') ? 'music' : 'water'
          activeTracks.set(this, name)
          starts.push(name)
        }, () => {})
      }
      return result
    }
    media.pause = function () { activeTracks.delete(this); return pause.call(this) }
    window.trackList = () => [...activeTracks.values()].sort().join(',')
  })
  await page.goto('http://127.0.0.1:' + server.address().port)
  await page.waitForFunction(() => !!window.room)
  const click = () => page.locator('#switch').click()
  const apply = (water, music) => page.evaluate(state => room.setState(state), { water, music })
  const expectTracks = names => page.waitForFunction(expected => trackList() === expected, names)

  await t.test('montagem, GET, clique sintético e preferência muda', async () => {
    await apply(true, true)
    await page.locator('#switch').evaluate(el => el.click())
    assert.equal(await page.evaluate(() => unlocked), false)
    await page.evaluate(() => definirMudo(true))
    await click()
    assert.equal(await page.evaluate(() => unlocked), false)
    await apply(true, true)
    assert.deepEqual(requests, [])
    await page.evaluate(() => definirMudo(false))
  })
  await t.test('gesto real seguido de confirmação assíncrona, canais independentes e idempotência', async () => {
    await click()
    assert.equal(await page.evaluate(() => unlocked), true)
    await page.waitForTimeout(200)
    assert.equal(await page.evaluate(() => room.unlock(lastEvent)), false)
    assert.ok(requests.every(url => url.endsWith('/silencio.mp3')))
    await apply(false, true)
    await expectTracks('music')
    assert.ok(!requests.some(url => url.endsWith('/fonte.mp3')))
    await apply(true, true)
    await expectTracks('music,water')
    const measurements = await page.evaluate(() => [...activeTracks.keys()].map(track => {
      if (!track.buffer) return { duration: track.duration }
      const pcm = track.buffer.getChannelData(0)
      const peak = samples => samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0)
      return { duration: track.buffer.duration, peak: peak(pcm), tail: peak(pcm.subarray(-track.buffer.sampleRate)) }
    }).sort((a, b) => a.duration - b.duration))
    assert.equal(measurements.length, 2)
    // Media Foundation estima a duração do MP3 ao abrir. O AudioBuffer já contém todo o PCM.
    for (const [i, expected] of [12, 26].entries()) {
      const { duration, peak } = measurements[i]
      assert.ok(Math.abs(duration - expected) < (peak === undefined ? 0.5 : 0.02), JSON.stringify(measurements))
    }
    for (const {peak} of measurements) {
      if (peak !== undefined) assert.ok(peak > 0.006 && peak < 0.04)
    }
    if (measurements[1].tail !== undefined) assert.ok(measurements[1].tail < 0.0001)
    await apply(true, true)
    await apply(true, false)
    await expectTracks('water')
    assert.deepEqual(await page.evaluate(() => starts), ['music', 'water'])
  })
  await t.test('mudo local, preferência de outra aba, aba oculta e suspensão', async () => {
    await page.evaluate(() => definirMudo(true))
    await expectTracks('')
    await page.evaluate(() => definirMudo(false))
    await apply(true, true)
    await expectTracks('')
    await click()
    await apply(true, false)
    await expectTracks('water')
    await page.evaluate(() => {
      localStorage.setItem('casal:som-mudo', '1')
      window.dispatchEvent(new Event('storage'))
    })
    await expectTracks('')
    await page.evaluate(() => definirMudo(false))
    await click()
    await apply(false, true)
    await expectTracks('music')
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      room.setState({water: true, music: true})
      delete document.hidden
    })
    await expectTracks('')
    await click()
    await apply(true, false)
    await expectTracks('water')
    await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
    await expectTracks('')
  })
  await t.test('troca de cômodo, resposta atrasada e desmontagem repetida', async () => {
    await click()
    await apply(true, true)
    await expectTracks('music,water')
    await page.evaluate(() => {
      window.previous = room
      window.room = createRoomAmbience()
      previous.setState({ water: true, music: true })
      room.setState({ water: true, music: true })
    })
    await expectTracks('')
    await click()
    await apply(false, true)
    await expectTracks('music')
    await page.evaluate(() => { previous.dispose(); previous.dispose() })
    await expectTracks('music')
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await expectTracks('')
    await click()
    await page.evaluate(() => {
      room.setState({ water: true, music: true })
      room.dispose()
      room.dispose()
    })
    await page.waitForTimeout(200)
    await expectTracks('')
    assert.deepEqual(errors, [])
  })
  await t.test('reoferece escuta após falha HTTP e interrupção, uma notificação por mudança', async () => {
    await page.reload()
    await page.waitForFunction(() => !!window.room)
    assert.deepEqual(await page.evaluate(() => armedChanges), [])
    failWater = true
    await click()
    await click()
    await apply(true, false)
    await page.waitForFunction(() => armedChanges.at(-1) === false)
    assert.deepEqual(await page.evaluate(() => armedChanges), [true, false])
    failWater = false
    await click()
    await apply(true, false)
    await expectTracks('water')
    await page.evaluate(async () => {
      if (audioCtx()) await audioCtx().suspend()
      else [...activeTracks.keys()][0].pause()
    })
    await page.waitForFunction(() => armedChanges.length === 4)
    await click()
    await apply(true, false)
    await expectTracks('water')
    await page.evaluate(() => { room.dispose(); room.dispose() })
    assert.deepEqual(await page.evaluate(() => armedChanges), [true, false, true, false, true, false])
  })
})
