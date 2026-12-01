import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './disposable-api.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const placements = {
  sala: [['luminaria', 3, 3], ['velas', 4, 4], ['vitrola', 6, 3], ['som', 6, 2], ['sofa', 3, 1]],
  quintal: [['fonte', 6, 4]],
}

// Observe the same scene and camera that the production render loop just drew.
function observe(scene, camera, renderer, room) {
  const item = name => {
    let found
    scene.traverse(n => { if (n.name === name && n.userData.lotHit?.kind === 'item') found = n })
    return found
  }
  const lamp = item('lamp'), disc = item('record_player')?.getObjectByName('fixture-platter')
  const fountain = item('fountain'), water = fountain?.getObjectByName('fixture-water')
  const sun = scene.children.find(n => n.isDirectionalLight)
  const lights = scene.children.filter(n => n.isPointLight && n.visible)
  const halo = lamp?.getObjectByName('fixture-light')
  const cone = item('speaker')?.getObjectByName('speaker_enamel')?.geometry.attributes.position
  let coneDepth
  if (cone) for (let i = 0; i < cone.count; i++) {
    if (Math.abs(cone.getZ(i) - .094) < .02) { coneDepth = cone.getZ(i); break }
  }
  const sample = (root, x, y, z) => {
    if (!root) return null
    const p = camera.position.clone().set(x, y, z)
    root.localToWorld(p).project(camera)
    return [(p.x + 1) / 2, (1 - p.y) / 2]
  }
  return {
    room, coneDepth, bound: Boolean(halo && water && disc), lights: lights.length,
    localShadows: lights.some(l => l.castShadow), sunlightShadow: Boolean(sun?.castShadow && sun.shadow.map),
    flames: item('candles')?.getObjectByName('candles_glow')?.visible, halo: halo?.visible,
    disc: disc?.visible, yaw: disc?.rotation.y, streams: water?.visible,
    waterCount: fountain?.getObjectByName('fountain_water')?.geometry.index.count,
    lamp: sample(lamp, 0, 1.65, 0), floor: sample(lamp, .45, .002, .35),
    fountain: sample(fountain, 0, .98, 0), shade: sample(item('speaker'), .28, .002, -.3),
    sunRGB: sun?.color.getHexString(), pixelRatio: renderer.getPixelRatio(),
  }
}

test('interruptores reais na casa e no quintal sobrevivem ao reinício da API e do navegador', { timeout: 240000 }, async t => {
  const temp = await mkdtemp(path.join(tmpdir(), 'lot-fixture-restart-'))
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }))
  const shots = process.env.LOT_FIXTURE_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  const captures = {}, errors = []
  for (const restart of [false, true]) {
    const server = await startApi(temp)
    let vite, browser
    try {
      vite = await createServer({ root, cacheDir: path.join(temp, 'vite'), logLevel: 'error',
        plugins: [{ name: 'observe-rendered-fixtures', enforce: 'pre', transform(code, id) {
          if (!id.endsWith('/lotWorld.js')) return
          const call = 'renderer.render(scene,view.camera)'
          assert.ok(code.includes(call))
          return code.replace(call, call + '\nwindow.readFixtureScene = () => (' + observe.toString() +
            ')(scene,view.camera,renderer,state.activeRoom?.code)')
        } }],
        server: { host: '127.0.0.1', port: 0, hmr: false, watch: null,
          proxy: { '/api': server.api, '/ws': { target: server.api, ws: true } } },
      })
      await vite.listen()
      browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] })
      const page = await browser.newPage({ viewport: { width: 1250, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' })
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', m => { if (m.type() === 'warning' && /Planta leve ativada/.test(m.text())) errors.push(m.text()) })
      const login = await page.request.post(server.api + '/api/auth/login', { data: { slug: 'ele', password: 'teste-ele' } })
      assert.equal(login.status(), 200)
      const { token } = await login.json()
      const request = async (method, endpoint, data) => {
        const res = await page.request.fetch(server.api + endpoint, { method, data, headers: { Authorization: 'Bearer ' + token } })
        assert.ok(res.ok(), endpoint + ' ' + await res.text())
        return res.json()
      }
      if (!restart) {
        for (const [code, positions] of Object.entries(placements)) {
          const r = (await request('GET', '/api/house')).rooms.find(r => r.code === code)
          const items = []
          for (const [shape, col, row] of positions) {
            const furniture = 'house_' + shape
            await request('POST', '/api/shop/buy', { code: furniture, quantity: 1 })
            items.push({ code: furniture, col, row, dir: 0 })
          }
          await request('PUT', '/api/house/room/' + code + '/layout', { revision: r.revision, items })
        }
      }
      await page.addInitScript(v => localStorage.setItem('casal.token', v), token)
      await page.goto(vite.resolvedUrls.local[0] + 'casa')
      const canvas = page.locator('.world-drawing canvas[data-ready="true"]')
      await canvas.waitFor()
      await page.waitForFunction(() => window.readFixtureScene?.().bound)
      const group = name => page.getByRole('group', {name: 'Interruptores de ' + name})
      const toggle = (name, label) => group(name).getByRole('button', {name: new RegExp('^' + label)})
      const button = name => page.getByRole('button', {name, exact: true})
      const period = async name => {
        const change = page.getByRole('button', {name: /^Mudar iluminação, atual/})
        for (let i = 0; i < 3; i++) {
          if ((await change.getAttribute('aria-label')).endsWith(name)) return
          await change.click()
        }
        throw Error('Período indisponível: ' + name)
      }
      const state = () => page.evaluate(() => window.readFixtureScene())
      async function capture(name) {
        await canvas.scrollIntoViewIfNeeded()
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        captures[name] = await state()
        if (shots) await canvas.screenshot({ path: path.join(shots, name + '.png') })
      }
      async function waitState(expected) {
        await page.waitForFunction(expected => {
          const actual = window.readFixtureScene()
          return Object.entries(expected).every(([k, v]) => actual[k] === v)
        }, expected)
      }
      await page.getByText('Cômodos · Sala',{exact:true}).click()
      await button('Aproximar casa').click()
      await button('Aproximar casa').click()
      await period('Noite')
      if (!restart) {
        await waitState({ room: 'sala', halo: false, flames: false, disc: false, streams: false, lights: 0 })
        await capture('sala-noite-apagada')
        await toggle('Sala', 'Iluminação').click()
        await toggle('Sala', 'Música').click()
      }
      await waitState({ room: 'sala', halo: true, flames: true, disc: true, lights: 2, localShadows: false, sunlightShadow: true })
      assert.equal(await toggle('Sala', 'Música').getAttribute('aria-pressed'), 'true')
      if(restart){
        const listen=group('Sala').getByRole('button',{name:/Ouvir neste aparelho|Ativar som neste aparelho/})
        await listen.click()
        await listen.waitFor({state:'hidden'})
      }
      const { yaw, coneDepth } = await state()
      await page.waitForFunction(({ yaw, coneDepth }) => {
        const current = window.readFixtureScene()
        return current.yaw !== yaw && Math.abs(current.coneDepth - coneDepth) > .0001
      }, { yaw, coneDepth })
      await capture(restart ? 'sala-reiniciada' : 'sala-noite-acesa')
      if (!restart) { await period('Tarde'); await capture('sala-tarde-acesa') }
      await page.getByRole('group', {name: 'Cômodos'}).getByRole('button', {name: 'Quintal', exact: true}).click()
      await period('Tarde')
      for (let i = 0; i < 3; i++) await button('Aproximar casa').click()
      if (!restart) {
        await waitState({ room: 'quintal', streams: false })
        await capture('fonte-parada')
        await toggle('Quintal', 'Fonte').click()
      }
      await waitState({ room: 'quintal', streams: true })
      await capture(restart ? 'fonte-reiniciada' : 'fonte-ligada')
      assert.equal(await toggle('Quintal', 'Fonte').getAttribute('aria-pressed'), 'true')
      const { rooms } = await request('GET', '/api/house')
      for (const [code, controls] of Object.entries({ sala: ['lights', 'music'], quintal: ['water'] })) {
        const r = rooms.find(r => r.code === code)
        for (const control of controls) assert.equal(r.ambience[control].enabled, true)
      }
    } finally {
      await browser?.close()
      await vite?.close()
      await server.close()
    }
  }
  assert.deepEqual(errors, [])
  assert.ok(captures['fonte-ligada'].waterCount > captures['fonte-parada'].waterCount)
  assert.equal(captures['fonte-ligada'].waterCount, captures['fonte-reiniciada'].waterCount)
  if (shots) await writeFile(path.join(shots, 'medidas.json'), JSON.stringify(captures, null, 2))
  t.diagnostic('Sala e quintal conferidos em dois processos independentes da API e do Chrome.')
})
