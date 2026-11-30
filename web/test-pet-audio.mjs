// node --test test-pet-audio.mjs (Playwright no NODE_PATH ou instalado localmente).
// PET_AUDIO_BROWSER=firefox ou webkit usa a instalação do Playwright.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { build } from 'esbuild'
import { GRAVACOES, PASSOS, carregarVoz } from './src/petAudio.js'

const require = createRequire(import.meta.url)
const { chromium, firefox, webkit, devices } = require('playwright')
const motor = process.env.PET_AUDIO_BROWSER || 'chrome'
const paths = new Set([...Object.values(GRAVACOES).flat(), ...PASSOS])
const pet = { id: 1, active: true, chosen: true, species: 'gato', name: 'Pet de teste', room_code: 'sala', mood: 'feliz' }
const rooms = ['sala', 'cozinha'].map((code, i) => ({
  code, name: code, x: 6 + i * 4, y: 10, w: 4, h: 4, unlocked: true, floor: 'padrao', wall: 'padrao', items: [], mess: [],
}))
const casa = { rooms, pet, pets: [pet], balance: 0, catalog: [], floors: [], walls: [],
  doors: [{ a: 'sala', b: 'cozinha', axis: 'v', x: 10, y: 11 }] }
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('./test-pet-audio.fixture.jsx', import.meta.url))],
  bundle: true, write: false, jsx: 'automatic', define: { 'import.meta.env.VITE_API_URL': '""', 'process.env.NODE_ENV': '"production"' },
})

test('falha parcial de rede: conserva os recortes bons e recupera só o que faltou', async t => {
  let agora = 1000
  t.mock.method(performance, 'now', () => agora)
  const contagens = new Map()
  const caminhos = GRAVACOES.cachorro
  t.mock.method(globalThis, 'fetch', async path => {
    const n = (contagens.get(path) || 0) + 1
    contagens.set(path, n)
    return { ok: path !== caminhos[0] || n > 1, arrayBuffer: async () => new ArrayBuffer(4) }
  })
  const ctx = { decodeAudioData: (bytes, pronto) => pronto({ duration: 0.5 }) }
  const primeiros = await Promise.all([carregarVoz(ctx, 'cachorro'), carregarVoz(ctx, 'cachorro')])
  assert.deepEqual(primeiros.map(lista => lista.length), [2, 2])
  assert.equal((await carregarVoz(ctx, 'cachorro')).length, 2)
  assert.deepEqual(caminhos.map(path => contagens.get(path)), [1, 1, 1])
  agora += 30001
  assert.equal((await carregarVoz(ctx, 'cachorro')).length, 3)
  assert.deepEqual(caminhos.map(path => contagens.get(path)), [2, 1, 1])
})

test('Sons de pets no ' + motor, async t => {
  const motores = { chrome: chromium, firefox, webkit }
  const browser = await motores[motor].launch(motor === 'chrome' ? { channel: 'chrome' } : {})
  t.after(() => browser.close())
  const erros = []

  async function pagina({ falha = false, movel = false } = {}) {
    const perfil = motor === 'webkit' ? devices['iPhone 13'] : devices['Pixel 7']
    const context = await browser.newContext(movel ? { ...perfil, isMobile: motor !== 'firefox' } : {})
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', e => { erros.push(e.message); console.error(e.message) })
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width"><style>#root,.lot-holder{width:360px;height:270px;overflow:auto}</style><div id="root"></div><script src="/fixture.js"></script>' })
      if (path === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text })
      if (paths.has(path)) return route.fulfill(falha ? { status: 503 } : {
        contentType: 'audio/ogg', body: await readFile(new URL('./public' + path, import.meta.url)),
      })
      if (path === '/api/house') return route.fulfill({ json: casa })
      if (path === '/api/pet/cuddle') return route.fulfill({ json: { pet } })
      return route.fulfill({ status: 404 })
    })
    await page.goto('http://127.0.0.1/')
    await page.locator('.pet-canvas').waitFor()
    return page
  }

  const probe = await pagina()
  const temAudio = await probe.evaluate(() => !!(window.AudioContext || window.webkitAudioContext))
  await probe.context().close()
  if (!temAudio) {
    await t.test('sem Web Audio: canvas e botão de carinho continuam funcionando', async () => {
      const page = await pagina({ movel: true })
      await page.locator('.pet-canvas').tap()
      await page.evaluate(() => qa.casa())
      await page.getByRole('button', { name: 'Fazer carinho' }).tap()
      await page.getByText('Pet de teste adorou o carinho.').waitFor()
      assert.equal(await page.evaluate(() => qa.estado()), undefined)
      await page.context().close()
    })
    assert.deepEqual(erros, [])
    return
  }
  await t.test('primeiro gesto no canvas, carinho, marcha do lote e mudo imediato', async () => {
    const page = await pagina({ movel: true })
    const canvas = page.locator('.pet-canvas')
    assert.equal(await page.evaluate(() => qa.estado()), undefined)
    await canvas.tap()
    await page.waitForFunction(() => qa.fontes().length && qa.estado() === 'running')
    await page.evaluate(() => qa.preparar())
    await page.evaluate(() => { qa.definirMudo(true); qa.definirMudo(false); qa.limpar() })
    await canvas.tap()
    await canvas.tap()
    assert.deepEqual(await page.evaluate(() => qa.fontes()), ['/sons/gato-miado.ogg'])
    await page.waitForFunction(() => qa.nivel() > 0.002)
    await page.evaluate(() => { qa.definirMudo(true); window.casalSound('pet-step', 'coelho') })
    await page.waitForFunction(() => qa.nivel() === 0)
    assert.equal(await page.evaluate(() => qa.fontes().length), 1)
    await page.evaluate(() => { qa.definirMudo(false); qa.limpar(); qa.casa() })
    await page.getByRole('button', { name: 'Fazer carinho' }).tap()
    await page.waitForFunction(() => qa.fontes().includes('/sons/gato-miado.ogg'))
    await page.waitForFunction(() => qa.fontes().some(path => path.includes('/passo-')), null, { timeout: 15000 })
    await page.context().close()
  })

  await t.test('rodízio, passada e margem da mixagem a 44,1 e 48 kHz', async () => {
    const page = await pagina()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => qa.estado() === 'running')
    await page.evaluate(() => qa.preparar())
    const picos = []
    for (const taxa of [44100, 48000]) {
      for (const [especie, arquivos] of Object.entries(GRAVACOES)) {
        const vozes = []
        for (let i = 0; i < arquivos.length * 2; i++) {
          const { pico, eventos } = await page.evaluate(([e, t]) => qa.medir(e, 'voz', 1, t), [especie, taxa])
          assert.equal(eventos.length, 1)
          assert.ok(pico > 0.05 && pico < 0.8, especie + ' pico=' + pico)
          picos.push(pico)
          vozes.push(eventos[0].arquivo)
        }
        assert.deepEqual(vozes.slice(0, arquivos.length).sort(), [...arquivos].sort())
        assert.deepEqual(vozes.slice(arquivos.length).sort(), [...arquivos].sort())
        if (arquivos.length > 1) assert.notEqual(vozes[arquivos.length], vozes[arquivos.length - 1])
        const passo = await page.evaluate(([e, t]) => qa.medir(e, 'passo', 1, t), [especie, taxa])
        assert.ok(passo.pico > 0.012 && passo.pico < 0.13, especie + ' passo=' + passo.pico)
        assert.equal(passo.eventos.length, ['cachorro','coelho','passaro'].includes(especie) ? 2 : 1)
        if (passo.eventos.length === 2) {
          assert.notEqual(passo.eventos[0].arquivo, passo.eventos[1].arquivo)
          assert.ok(passo.eventos[1].quando > passo.eventos[0].quando)
        }
      }
    }
    console.log('Picos das vozes gravadas (dBFS):', ...[Math.min(...picos), Math.max(...picos)].map(x => (20 * Math.log10(x)).toFixed(1)))
    // Mesmo miado, mesma velocidade: metade do ganho deve produzir metade da amplitude.
    const niveis = await page.evaluate(async () => {
      const random = Math.random
      Math.random = () => 0.5
      try {
        return [await qa.medir('gato', 'voz', 1, 48000), await qa.medir('gato', 'voz', 0.5, 48000)].map(r => r.pico)
      } finally { Math.random = random }
    })
    assert.ok(Math.abs(niveis[1] / niveis[0] - 0.5) < 0.001)
    await page.evaluate(() => {
      qa.limpar()
      window.casalSound('pet', 'gato', { volume: 0 })
      window.casalSound('step', '', { volume: 0 })
    })
    assert.deepEqual(await page.evaluate(() => qa.fontes()), [])
    const impactos = await page.evaluate(() => {
      for (const especie of ['gato', 'gato', 'capivara', 'dragao']) window.casalSound('pet-step', especie)
      return qa.fontes()
    })
    assert.equal(impactos.length, 2)
    assert.ok(impactos.every(path => PASSOS.includes(path)))
    await page.context().close()
  })

  await t.test('reserva sem rede, bloqueio de armazenamento e retomada', async () => {
    const page = await pagina({ falha: true })
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error('indisponível') } })
    await page.locator('.pet-canvas').click()
    const nivelReserva = await page.evaluate(async () => {
      let maximo = 0
      for (let i = 0; i < 35 && maximo <= 0.001; i++) {
        maximo = Math.max(maximo, qa.nivel())
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      return { maximo, estado: qa.estado(), fontes: qa.fontes() }
    })
    assert.ok(nivelReserva.maximo > 0.001, JSON.stringify(nivelReserva))
    await page.evaluate(() => { qa.definirMudo(true); qa.limpar(); window.casalSound('pet', 'gato') })
    await page.waitForFunction(() => qa.nivel() === 0)
    assert.deepEqual(await page.evaluate(() => qa.fontes()), [])
    await page.evaluate(() => { qa.definirMudo(false); window.casalSound('pet', 'gato') })
    await page.waitForFunction(() => qa.nivel() > 0.001, null, { polling: 20 })
    await page.context().close()
  })
  assert.deepEqual(erros, [])
})
