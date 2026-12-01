import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('.', import.meta.url))
const shots = process.env.RUNNER_SCREENSHOT_DIR
const species = ['gato', 'cachorro', 'coelho', 'passaro', 'capivara', 'dragao']

test(
  'minijogos compartilham as seis espécies, alternam contexto e continuam em Lite',
  { timeout: 150000 },
  async () => {
    const cacheDir = await mkdtemp(path.join(tmpdir(), 'runner-vite-'))
    const server = await createServer({
      root,
      cacheDir,
      server: { host: '127.0.0.1', port: 0, hmr: false },
      logLevel: 'error'
    })
    let browser
    try {
      await server.listen()
      browser = await chromium.launch({
        channel: 'chrome',
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      })
      const page = await browser.newPage({ viewport: { width: 404, height: 810 }, reducedMotion: 'reduce' })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      let current = 'gato'
      const pet = () => ({
        species: current,
        name: 'Luna',
        chosen: true,
        age_days: 30,
        stats: { energy: 100 },
        accessories: { neck: 'lenco' }
      })
      await page.route('**/api/pet', (r) => r.fulfill({ json: { pet: pet() } }))
      await page.route('**/api/pet/game', r => r.fulfill({ json: { pet: pet(), coins: 0 } }))
      const url = server.resolvedUrls.local[0] + 'tests/runner-games.html'
      if (shots) await mkdir(shots, { recursive: true })
      async function shot(locator, name) {
        if (shots) await locator.screenshot({ path: path.join(shots, name + '.png') })
      }
      const button = (name) => page.getByRole('button', { name, exact: true })
      for (const animal of species) {
        current = animal
        await page.goto(url)
        await page.locator('.runner-frame canvas[data-render="3d"]').waitFor()
        if (shots && animal === 'gato') {
          await page.emulateMedia({ reducedMotion: 'no-preference' })
          const epoch = new Date('2026-01-20T12:00:00Z')
          await page.clock.install({ time: epoch })
          await page.clock.pauseAt(new Date(epoch.getTime() + 1000))
          await button('Começar a corrida').evaluate((el) => el.click())
          await page.clock.runFor(2150)
          await shot(page.locator('.runner-frame'), 'runner-depois')
          await page.clock.runFor(900)
          await page.locator('.runner-frame').press('ArrowUp')
          await page.clock.runFor(225)
          await shot(page.locator('.runner-frame'), 'runner-salto')
          await button('Pausar corrida').evaluate((el) => el.click())
          await page.clock.resume()
        } else {
          await button('Começar a corrida').evaluate((el) => el.click())
          await button('Pausar corrida').evaluate((el) => el.click())
        }
        await button('Bolinha').click()
        await page.locator('.pet-game canvas[data-render="3d"]').waitFor()
        assert.equal(await page.locator('.runner-frame canvas[data-render="3d"]').count(), 0)
        if (animal === 'gato')
          await page.evaluate(() => {
            Math.random = () => 0.01
          })
        await button('Começar aventura').click()
        await button('Pegar bolinha').click()
        await page.getByText('1/12', { exact: true }).waitFor()
        if (animal === 'gato') {
          await shot(page.locator('.pet-game'), 'ballGame-depois')
          await page.emulateMedia({ reducedMotion: 'reduce' })
        }
        if (animal === species.at(-1)) {
          await button('Corrida').click()
          await page.locator('.runner-frame canvas[data-render="3d"]').waitFor()
          await button('Continuar corrida').waitFor()
        }
      }
      await page.locator('.runner-frame canvas[data-render="3d"]').evaluate((c) => {
        c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
      })
      await page.locator('.runner-frame .runner-canvas').waitFor({ state: 'visible' })
      await button('Continuar corrida').click()
      const lite = await browser.newPage({ viewport: { width: 390, height: 780 } })
      await lite.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          return type.startsWith('webgl') ? null : original.call(this, type, ...args)
        }
      })
      await lite.route('**/api/pet', (r) => r.fulfill({ json: { pet: pet() } }))
      await lite.route('**/api/pet/game', r => r.fulfill({ json: { pet: pet(), coins: 0 } }))
      await lite.goto(url)
      await lite.getByRole('button', { name: 'Começar a corrida' }).click()
      await lite.locator('.runner-canvas').waitFor({ state: 'visible' })
      await lite.getByRole('button', { name: 'Bolinha', exact: true }).click()
      await lite.getByRole('button', { name: 'Começar aventura' }).click()
      // The Lite target bounces continuously. Hit its current screen position
      // without waiting for Playwright's stationary-element check.
      await lite.locator('.game-ball').click({ force: true })
      await lite.getByText('1/12', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await browser?.close()
      await server.close()
      await rm(cacheDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
    }
  }
)
