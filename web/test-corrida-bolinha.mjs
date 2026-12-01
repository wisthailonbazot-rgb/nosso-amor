// node --test test-corrida-bolinha.mjs (Chrome e Playwright local ou no NODE_PATH).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { browserFixture } from './tests/browser-fixture.mjs'

const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright')
const motor = process.env.GAME_BROWSER || 'chrome'
const css = await readFile(new URL('./src/styles.css', import.meta.url), 'utf8')
const files = await browserFixture({
  stdin: {
    contents: "import { createRoot } from 'react-dom/client'; import Games from './src/screens/Games'; createRoot(document.querySelector('main')).render(<Games />)",
    loader: 'jsx', resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
})

test('minijogos locais no '+motor, async t => {
  const browser = await ({chrome:chromium,webkit})[motor].launch(motor==='chrome'?{channel:'chrome'}:{})
  t.after(() => browser.close())

  async function abrir(t, energia = 100) {
    const page = await browser.newPage(motor==='webkit'?devices['iPhone 13']:devices['Pixel 7'])
    await page.addInitScript(() => {
      window.comandos = []
      window.casalSound = som => window.comandos.push(som)
      for (const key of ['AudioContext','webkitAudioContext']) Object.defineProperty(window,key,{value:undefined})
    })
    t.after(() => page.context().close())
    page.setDefaultTimeout(8000)
    const envios = []
    const pet = { chosen: true, species: 'gato', name: 'Luna', stats: { energy: energia } }
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({
        contentType: 'text/html',
        body: `<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/jogo.css">${files.has('/fixture.css') ? '<link rel="stylesheet" href="/fixture.css">' : ''}<main></main><script type="module" src="/fixture.js"></script>`,
      })
      if (path === '/jogo.css') return route.fulfill({ contentType: 'text/css', body: css })
      if (files.has(path)) return route.fulfill(files.get(path))
      if (path === '/api/pet') return route.fulfill({ json: { pet } })
      if (path === '/api/pet/game') {
        envios.push(route.request().postDataJSON())
        return route.fulfill({ json: { pet, coins: 7 } })
      }
      return route.abort()
    })
    await page.clock.install({ time: new Date('2025-01-01T12:00:00Z') })
    await page.clock.pauseAt(new Date('2025-01-01T12:00:01Z'))
    await page.goto('http://jogo.test/')
    await page.getByRole('button', { name: 'Bolinha', exact: true }).waitFor()
    const botao = name => page.getByRole('button', { name, exact: true })
    const clicar = name => botao(name).evaluate(el => el.click())
    return { page, botao, clicar, envios }
  }

  await t.test('bolinha conserva vidas, tempo e prazo do alvo ao trocar de jogo', async t => {
    const { page, botao, clicar, envios } = await abrir(t)
    await botao('Bolinha').tap({ force: true })
    await botao('Começar aventura').tap({ force: true })
    await page.clock.runFor(1600)
    const hud = page.locator('.pet-game .game-hud')
    const antes = await hud.innerText()
    await clicar('Corrida')
    await page.clock.runFor(4500)
    await clicar('Bolinha')
    assert.equal(await hud.innerText(), antes)
    assert.equal(envios.length, 0)
    await clicar('Continuar bolinha')
    await page.clock.runFor(199)
    assert.equal(await hud.innerText(), antes)
    await page.clock.runFor(2)
    await hud.getByRole('img', { name: '2 de 3 vidas' }).waitFor()
  })

  await t.test('bolinha suspensa pelo celular só envia tempo jogado, uma vez', async t => {
    const { page, botao, clicar, envios } = await abrir(t)
    await clicar('Bolinha')
    await clicar('Começar aventura')
    for (let i = 0; i < 10; i++) {
      await page.clock.runFor(520)
      await clicar('Pegar bolinha')
    }
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('pagehide'))
    })
    await page.clock.fastForward(190000)
    await page.evaluate(() => {
      delete document.hidden
      window.dispatchEvent(new Event('pageshow'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.equal(await botao('Pegar bolinha').count(), 0)
    await clicar('Continuar bolinha')
    await page.keyboard.press('Enter')
    await clicar('Pegar bolinha')
    await page.getByText(/7 Corações/).waitFor()
    assert.equal(envios.length, 1)
    assert.equal(envios[0].score, 12)
    assert.deepEqual(await page.evaluate(() => window.comandos),
      ['bolinha-inicio', ...Array(12).fill('bolinha-pegar'), 'bolinha-vitoria'])
    assert.equal(envios[0].duration_ms, 5200)
    assert.ok(envios[0].match_id)
  })

  await t.test('bolinha só anuncia erro ao perder vida, encerra uma vez e não toca durante a pausa', async t => {
    const { page, clicar, envios } = await abrir(t)
    await clicar('Bolinha')
    await clicar('Começar aventura')
    await clicar('Pausar bolinha')
    await page.clock.fastForward(25000)
    assert.deepEqual(await page.evaluate(() => window.comandos), ['bolinha-inicio'])
    await clicar('Continuar bolinha')
    await page.clock.runFor(4000)
    await page.getByText(/7 Corações/).waitFor()
    assert.deepEqual(await page.evaluate(() => window.comandos), [
      'bolinha-inicio', ...Array(3).fill('bolinha-escapou'), 'bolinha-fim'
    ])
    assert.equal(envios.length, 1)
  })

  await t.test('corrida respeita Espaço no botão focado e setas na pista', async t => {
    const { page, botao, clicar } = await abrir(t)
    await botao('Começar a corrida').focus()
    await page.keyboard.press('Space')
    const pista = page.locator('.runner-frame')
    assert.equal(await botao('Começar a corrida').count(), 0, 'Espaço ativa o botão focado')
    await page.evaluate(() => { window.comandos = []; window.casalSound = som => window.comandos.push(som) })
    await pista.focus()
    await page.keyboard.press('ArrowUp')
    assert.deepEqual(await page.evaluate(() => window.comandos), ['corrida-pulo'])
    await clicar('Pausar corrida')
    await botao('Continuar corrida').focus()
    await page.keyboard.press('Space')
    assert.equal(await botao('Pausar corrida').count(), 1)
  })

  await t.test('toque cancelado ou interrompido por pausa não pula na corrida', async t => {
    const { page, clicar } = await abrir(t)
    await clicar('Começar a corrida')
    const pista = page.locator('.runner-frame')
    await page.evaluate(() => { window.comandos = []; window.casalSound = som => window.comandos.push(som) })
    const toque = { pointerId: 4, pointerType: 'touch', clientY: 120 }
    await pista.dispatchEvent('pointerdown', toque)
    await pista.dispatchEvent('pointercancel', toque)
    assert.deepEqual(await page.evaluate(() => window.comandos), [])
    await pista.dispatchEvent('pointerdown', toque)
    await clicar('Pausar corrida')
    await clicar('Continuar corrida')
    await pista.dispatchEvent('pointerup', toque)
    assert.deepEqual(await page.evaluate(() => window.comandos), [])
    await pista.dispatchEvent('pointerdown', toque)
    await pista.dispatchEvent('pointerup', toque)
    assert.deepEqual(await page.evaluate(() => window.comandos), ['corrida-pulo'])
  })

  await t.test('toque, arrastos e teclado atravessam a pista inclusive após pausa no salto', async t => {
    const { page, botao, clicar, envios } = await abrir(t)
    await page.evaluate(() => { Math.random = () => 0.18 })
    await botao('Começar a corrida').tap({ force: true })
    const pista = page.getByRole('region', { name: 'Pista de corrida' })
    const box = await pista.boundingBox()
    const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
    await page.evaluate(() => { window.comandos = []; window.casalSound = som => window.comandos.push(som) })
    const cdp = motor === 'chrome' ? await page.context().newCDPSession(page) : null
    async function arrastar(dx, dy) {
      if (cdp) {
        const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
        await touch('touchStart', [{ x, y }])
        await touch('touchMove', [{ x: x + dx, y: y + dy }])
        await touch('touchEnd', [])
      } else {
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + dx, y + dy)
        await page.mouse.up()
      }
    }
    await arrastar(60, 0)
    assert.deepEqual(await page.evaluate(() => window.comandos), [])
    await arrastar(0, -50)
    assert.deepEqual(await page.evaluate(() => window.comandos), ['corrida-pulo'])
    await page.clock.runFor(3184)
    await page.touchscreen.tap(x, y)
    await page.clock.runFor(128)
    await clicar('Pausar corrida')
    await page.clock.fastForward(190000)
    await botao('Continuar corrida').focus()
    await page.keyboard.press('Space')
    assert.equal(await pista.evaluate(el => el === document.activeElement), true)
    await page.clock.runFor(390)
    await pista.getByRole('img', { name: '3 de 3 vidas' }).waitFor()
    // Cinco petiscos chegam antes dos galhos da sequência determinística.
    await page.clock.runFor(4298)
    await page.evaluate(() => { Math.random = () => 0.8 })
    await page.clock.runFor(2680)
    await pista.getByText('5 petiscos').waitFor()
    await arrastar(0, 50)
    await page.clock.runFor(1520)
    await page.keyboard.press('ArrowDown')
    await page.clock.runFor(900)
    await pista.getByRole('img', { name: '3 de 3 vidas' }).waitFor()
    await page.clock.runFor(1000)
    await pista.getByRole('img', { name: '2 de 3 vidas' }).waitFor()
    const sons = await page.evaluate(() => window.comandos)
    assert.equal(sons.filter(s => s === 'corrida-petisco').length, 5)
    assert.equal(sons.filter(s => s === 'corrida-impacto').length, 1)
    assert.equal(sons.filter(s => s === 'corrida-pouso').length, 2)
    assert.equal(sons.filter(s => s === 'corrida-abaixar').length, 2)
    assert.deepEqual(envios, [])
  })

  await t.test('corrida sobrevive à troca de aba e exclui o intervalo do resultado', async t => {
    const { page, botao, clicar, envios } = await abrir(t)
    await page.evaluate(() => { Math.random = () => 0.55 })
    await clicar('Começar a corrida')
    await page.clock.runFor(3500)
    const hud = page.locator('.runner-frame .game-hud')
    const antes = await hud.innerText()
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await botao('Continuar corrida').waitFor()
    await page.clock.runFor(1500)
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
    await clicar('Bolinha')
    await page.clock.fastForward(190000)
    await clicar('Corrida')
    assert.equal(await hud.innerText(), antes)
    await clicar('Continuar corrida')
    await page.clock.runFor(14000)
    await page.getByText(/7 Corações/).waitFor()
    assert.equal(envios.length, 1)
    const sons = await page.evaluate(() => window.comandos)
    assert.equal(sons.filter(s => s === 'corrida-impacto').length, 3)
    assert.equal(sons.at(-1), 'corrida-fim')
    assert.equal(envios[0].game, 'corrida')
    assert.ok(envios[0].duration_ms > 5000 && envios[0].duration_ms < 17500)
  })

  await t.test('em paisagem a pista cheia mantém altura para o salto e o botão de pausa cabe na tela', async t => {
    const { page, botao } = await abrir(t)
    await page.setViewportSize({ width: 844, height: 390 })
    await botao('Tela cheia').tap({ force: true })
    await botao('Começar a corrida').tap({ force: true })
    const pista = page.getByRole('region', { name: 'Pista de corrida' })
    await page.keyboard.press('ArrowUp')
    await page.clock.runFor(256)
    const box = await pista.boundingBox()
    assert.ok(box.width > 320 && box.height >= box.width * 150 / 320 - 1, JSON.stringify(box))
    const pausa = await botao('Pausar corrida').boundingBox()
    assert.ok(pausa.y >= box.y + box.height && pausa.y + pausa.height <= 390)
    await botao('Pausar corrida').tap({ force: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await botao('Continuar corrida').tap({ force: true })
    await page.clock.runFor(300)
    await pista.getByRole('img', { name: '3 de 3 vidas' }).waitFor()
  })

  await t.test('com 9 de energia só a bolinha pode começar', async t => {
    const { page, clicar, botao } = await abrir(t, 9)
    await page.getByText('Luna está cansado').waitFor()
    assert.equal(await botao('Começar a corrida').count(), 0)
    await clicar('Bolinha')
    assert.ok(await botao('Começar aventura').isEnabled())
  })
})
