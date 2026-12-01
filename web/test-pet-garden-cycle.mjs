import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createPetFrameLoop } from './src/render/petFrameLoop.js'
import { CLIPES, planoDe } from './src/render/petRig.js'
import { criarAnimacaoPet } from './src/render/petAnimation.js'

test('o salto do motor chega ao pouso e uma nova chave inicia outro salto', () => {
  const plano = planoDe('gato')
  const motor = criarAnimacaoPet()
  const pet = { id: 7, action: 'pular', actionKey: 1 }
  const dur = CLIPES.pular.dur / plano.velPasso
  motor.amostrar('pular', plano, 100, pet, false)
  const fim = motor.amostrar('pular', plano, 100 + dur * 1.5, pet, false)
  assert.equal(fim.fase, 1)
  assert.equal(motor.amostrar('pular', plano, 100 + dur * 2, { ...pet, actionKey: 2 }, false).fase, 0)
})

test('cadência a 30 e 60 fps com telas de 60/90/120/144 Hz; dt ao voltar e após atraso', () => {
  const pending = new Map()
  let id = 0
  const env = { window: new EventTarget(), document: new EventTarget(),
    requestAnimationFrame(fn) { pending.set(++id, fn); return id }, cancelAnimationFrame(id) { pending.delete(id) } }
  const saved = new Map(Object.keys(env).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, env)
  function step(now) {
    const callbacks = [...pending.values()]
    pending.clear()
    callbacks.forEach(fn => fn(now))
  }
  try {
    // O Chrome deste PC entrega cerca de 32 rAF/s no jardim móvel.
    // Inclui o equivalente perto de 60 e jitter nos dois extremos da faixa.
    for (const fps of [30, 60]) {
      const interval = 1000 / fps
      for (const ratios of [[0.9375], [0.901, 0.98, 1.099, 1.02]]) {
        const drawn = [], native = [0]
        const loop = createPetFrameLoop({}, now => { drawn.push(now); return 0 }, fps)
        try {
          loop.refresh()
          step(0)
          for (let i = 0; i < 256; i++) {
            native.push(native.at(-1) + ratios[i % ratios.length] * interval)
            step(native.at(-1))
          }
          const gaps = drawn.slice(1).map((now, i) => now - drawn[i]).sort((a,b) => a-b)
          const p95 = gaps[Math.ceil(gaps.length * 0.95) - 1]
          assert.equal(drawn.length, native.length, fps + ' fps: ' + gaps.length + '/256 intervalos desenhados, p95 ' + p95 + ' ms')
          assert.deepEqual(drawn, native)
          env.document.hidden = true
          env.document.dispatchEvent(new Event('visibilitychange'))
          loop.refresh()
          assert.equal(pending.size, 0)
          env.document.hidden = false
          env.document.dispatchEvent(new Event('visibilitychange'))
          step(native.at(-1) + 90000)
          assert.equal(drawn.length, native.length + 1)
        } finally { loop.dispose() }
      }
    }
    for (const fps of [30,60]) for (const hz of [60,90,120,144]) {
      const deltas = []
      const loop = createPetFrameLoop({}, (_, dt) => { deltas.push(dt); return 0 }, fps)
      loop.refresh(); loop.refresh()
      for (let i = 0; i <= hz; i++) {
        assert.equal(pending.size, 1)
        step(i * 1000 / hz)
      }
      assert.equal(deltas.length, fps + 1, fps + ' fps em ' + hz + ' Hz')
      assert.ok(Math.abs(deltas.reduce((a,b)=>a+b,0) - 1000) < 0.01)
      step(3000)
      assert.equal(deltas.at(-1), 120)
      env.window.dispatchEvent(new Event('pagehide'))
      loop.refresh()
      assert.equal(pending.size, 0)
      env.window.dispatchEvent(new Event('pageshow'))
      step(90000)
      assert.equal(deltas.at(-1), 0)
      loop.dispose()
      assert.equal(pending.size, 0)
    }
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})

test('alterar a velocidade preserva a fase percorrida', () => {
  const plano = planoDe('gato'), motor = criarAnimacaoPet()
  const ver = (t, velocidade) => motor.amostrar('andar', plano, t, { velocidade }, false).fase
  ver(0, 1)
  const antes = ver(240, 1)
  assert.equal(ver(240, 1.8), antes)
  assert.ok(ver(245, 1.8) > antes)
  const reduzida = motor.amostrar('andar', plano, 260, {}, true).fase
  assert.ok(Math.abs(ver(90260, 1) - reduzida) < 1e-8, 'retoma a fase visível após repouso reduzido')
})

test('jardim real, cadência e gestos', {timeout:120000}, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pet-ciclo-'))
  let server, browser
  try {
    server = await createServer({ cacheDir: dir, logLevel: 'error', optimizeDeps: { entries: ['tests/pet-garden-cycle.jsx'] },
      server: { host: '127.0.0.1', port: 0, hmr: false } })
    await server.listen()
    browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader','--enable-unsafe-swiftshader'] })
    const page = await browser.newPage({ viewport: {width:500,height:540}, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => { window.__THREE_DEVTOOLS__ = new EventTarget() })
    await page.route('**/ciclo.html', r => r.fulfill({contentType:'text/html', body:
      '<main style="position:relative;height:380px"></main><script type="module" src="/tests/pet-garden-cycle.jsx"></script>'}))
    await page.goto(server.resolvedUrls.local[0] + 'ciclo.html')
    await page.locator('[data-renderer="webgl"]').waitFor()
    await page.waitForFunction(() => garden.frames() > 0)
    await t.test('jardim mantém a vista da gata dentro do orçamento, incluindo as sombras', async () => {
      const triangles = await page.evaluate(() => garden.triangles())
      assert.ok(triangles > 0 && triangles < 320000, triangles + ' triângulos no quadro')
    })
    const frames = () => page.evaluate(() => garden.frames())
    await t.test('reação reduzida: uma pose de entrada e uma de saída', async () => {
      await page.waitForTimeout(350)
      const p = await page.evaluate(() => garden.head())
      const antes = await frames()
      await page.mouse.click(p.x, p.y)
      await page.waitForFunction(base => garden.frames() >= base + 2, antes, {timeout:6500})
      await page.waitForTimeout(250)
      const n = await frames() - antes
      assert.ok(await page.evaluate(() => garden.events.includes('inspect')))
      t.diagnostic('Desenhos da reação reduzida: ' + n)
      assert.ok(n >= 2 && n <= 4, n + ' desenhos durante o gesto estático')
    })
    await t.test('render do pai com os mesmos dados não repinta WebGL reduzido', async () => {
      const antes = await frames()
      for(let i=0;i<5;i++) await page.evaluate(async () => { garden.render(); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))) })
      assert.equal(await frames() - antes, 0)
    })
    await t.test('arrasto sem pointermove e cancelamento não chamam no jardim 3D', async () => {
      const canvas = page.locator('.pet-garden-gl')
      const r = await canvas.boundingBox()
      const p = {pointerId:5,isPrimary:true,button:0,pointerType:'touch',clientX:r.x+10,clientY:r.y+r.height-20}
      await canvas.dispatchEvent('pointerdown', p)
      await canvas.dispatchEvent('pointerup', {...p,clientX:p.clientX+60})
      await canvas.dispatchEvent('pointerdown', p)
      await canvas.dispatchEvent('pointercancel', p)
      assert.equal(await page.evaluate(() => garden.events.includes('call')), false)
      await canvas.dispatchEvent('pointerdown', p)
      await canvas.dispatchEvent('pointerup', p)
      assert.equal(await page.evaluate(() => garden.events.filter(e=>e==='call').length), 1)
    })
    await t.test('WebGL normal anima, sai da viewport, volta e estabiliza o buffer', async () => {
      const pose = await page.evaluate(() => garden.headAngle())
      await page.emulateMedia({ reducedMotion:'no-preference' })
      const base = await frames()
      await page.waitForFunction(base => garden.frames() >= base + 4, base)
      assert.notEqual(await page.evaluate(() => garden.headAngle()), pose)
      await page.evaluate(() => {
        document.body.style.height = '2600px'
        window.scrollTo(0, 1800)
      })
      await page.waitForTimeout(450)
      const fora = await frames()
      await page.waitForTimeout(400)
      assert.equal(await frames(), fora)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForFunction(base => garden.frames() > base, fora)
      await page.emulateMedia({ reducedMotion:'reduce' })
      await page.setViewportSize({width:560,height:540})
      await page.waitForTimeout(500)
      const canvas = page.locator('.pet-garden-gl')
      await canvas.evaluate(c => {
        window.reallocations = 0
        new MutationObserver(records => { window.reallocations += records.length })
          .observe(c, {attributes:true, attributeFilter:['width','height']})
      })
      const antes = await frames()
      await page.evaluate(() => garden.render())
      await page.waitForTimeout(300)
      assert.equal(await page.evaluate(() => reallocations), 0)
      assert.equal(await frames(), antes)
    })
    await t.test('fallback, arrasto e cancelamento no fundo não chamam', async () => {
      await page.locator('.pet-garden-gl').evaluate(c => c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
      const chamadas = await page.evaluate(() => garden.events.filter(e => e==='call').length)
      const canvas = page.locator('[data-renderer="fallback"] .pet-canvas')
      await canvas.waitFor()
      const r = await canvas.boundingBox()
      const p = { pointerId: 3, pointerType:'touch', isPrimary:true, button:0, clientX:r.x+5, clientY:r.y+5 }
      for(const type of ['pointerdown','pointercancel','pointerdown']) await canvas.dispatchEvent(type,p)
      await canvas.dispatchEvent('pointerup',{...p,clientX:p.clientX+80})
      assert.equal(await page.evaluate(() => garden.events.filter(e => e==='call').length), chamadas)
      await canvas.dispatchEvent('pointerdown',p)
      await canvas.dispatchEvent('pointerup',p)
      assert.equal(await page.evaluate(() => garden.events.filter(e => e==='call').length), chamadas + 1)
    })
    await t.test('fallback normal pinta e suspende fora de tela; reduzido fica em repouso', async () => {
      const count = () => page.evaluate(() => window.pixelFrames)
      await page.evaluate(() => {
        window.pixelFrames = 0
        const clear = CanvasRenderingContext2D.prototype.clearRect
        CanvasRenderingContext2D.prototype.clearRect = function(...args) {
          if (this.canvas.matches('.pet-canvas')) window.pixelFrames++
          return clear.apply(this,args)
        }
      })
      await page.emulateMedia({ reducedMotion:'no-preference' })
      await page.waitForFunction(() => pixelFrames >= 3)
      await page.evaluate(() => window.scrollTo(0,1800))
      await page.waitForTimeout(250)
      const fora = await count()
      await page.waitForTimeout(250)
      assert.equal(await count(), fora)
      await page.evaluate(() => window.scrollTo(0,0))
      await page.waitForFunction(n => pixelFrames >= n+2, fora)
      await page.emulateMedia({ reducedMotion:'reduce' })
      await page.waitForTimeout(125)
      const parado = await count()
      await page.waitForTimeout(200)
      assert.equal(await count(), parado)
    })
    await t.test('buscar em 2D sai do repouso reduzido, pausa e retoma; WebGL volta na mesma sessão', async () => {
      await page.evaluate(() => garden.fetch())
      await page.locator('.pet-fetch-pixel').waitFor()
      const antes = await page.evaluate(() => garden.time())
      await page.waitForTimeout(250)
      assert.equal(await page.evaluate(() => garden.time()), antes)
      const canvas = page.locator('.pet-fetch-pixel')
      const r = await canvas.boundingBox()
      const p = {pointerId:8,isPrimary:true,button:0,pointerType:'touch',clientX:r.x+r.width/2,clientY:r.y+r.height*0.8}
      await canvas.dispatchEvent('pointerdown',p)
      await page.evaluate(() => { garden.pause(true); garden.pause(false) })
      await canvas.dispatchEvent('pointerup',p)
      assert.equal(await page.evaluate(() => garden.phase()), 'ready')
      await canvas.dispatchEvent('pointerdown',p)
      await canvas.dispatchEvent('pointercancel',p)
      assert.equal(await page.evaluate(() => garden.phase()), 'ready')
      await canvas.dispatchEvent('pointerdown',p)
      await canvas.dispatchEvent('pointerup',p)
      assert.equal(await page.evaluate(() => garden.phase()), 'chase')
      await page.waitForFunction(t => garden.time() > t + 0.1, antes)
      await page.evaluate(() => garden.pause(true))
      const pausado = await page.evaluate(() => garden.time())
      await page.waitForTimeout(250)
      assert.equal(await page.evaluate(() => garden.time()), pausado)
      await page.evaluate(() => garden.pause(false))
      await page.waitForFunction(t => garden.time() > t, pausado)
      await page.getByRole('button',{name:'Tentar abrir a vista giratória'}).click()
      await page.locator('[data-renderer="webgl"]').waitFor()
      assert.equal(await page.locator('.pet-fetch-pixel').count(), 0)
      assert.ok(await page.evaluate(() => garden.time()) >= pausado)
      await page.evaluate(() => garden.close())
      const fim = await frames()
      await page.waitForTimeout(250)
      assert.equal(await frames(), fim)
    })
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close(); await server?.close()
    await rm(dir, { recursive:true, force:true, maxRetries:5, retryDelay:150 })
  }
})
