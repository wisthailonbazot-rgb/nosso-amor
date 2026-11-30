// PET_AUDIO_BROWSER=webkit ou firefox para testar outro motor.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'
import { createServer } from 'vite'

const html = `<!doctype html><meta charset="utf-8"><button>Ouvir</button>
<script type="module">
  import { installSounds } from '/src/sound.js'
  installSounds()
  window.escutar = () => {
    if (window.arquivo) {
      window.amostra = new Audio(window.arquivo)
      amostra.play().catch(e => window.erro = e.message)
    } else {
      window.casalSound('pet-foley', { species: 'gato', action: 'carinho' })
    }
  }
  document.querySelector('button').onclick = escutar
</script>`

const nome = process.env.PET_AUDIO_BROWSER || 'chrome'
const motor = { chrome: chromium, firefox, webkit }[nome]

test('MP3 por HTTP no elemento de áudio nativo do ' + nome, async t => {
  const root = fileURLToPath(new URL('./', import.meta.url))
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'casal-audio-nativo-'))
  t.after(() => rm(cacheDir, { recursive: true, force: true }))
  const server = await createServer({ root, cacheDir, configFile: false, logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false }, optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'pagina-de-audio', configureServer(vite) {
      vite.middlewares.use('/qa-nativo', (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end(html)
      })
    } }],
  })
  await server.listen()
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.httpServer.address().port

  const browser = await motor.launch(nome === 'chrome' ? { channel: 'chrome' } : {})
  t.after(() => browser.close())
  const page = await browser.newPage()
  const pedidos = []
  page.on('request', req => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/sons/')) pedidos.push(url.pathname)
  })
  await page.addInitScript(() => {
    for (const key of ['AudioContext', 'webkitAudioContext']) {
      Object.defineProperty(window, key, { configurable: true, value: undefined })
    }
    const play = HTMLMediaElement.prototype.play
    window.reproduzidos = []
    HTMLMediaElement.prototype.play = function () {
      const tomada = { path: new URL(this.src).pathname, iniciou: false }
      window.reproduzidos.push(tomada)
      this.addEventListener('playing', () => tomada.iniciou = true, { once: true })
      this.addEventListener('ended', () => tomada.fim = this.currentTime, { once: true })
      return play.call(this)
    }
  })
  await page.goto(base + '/qa-nativo')
  await page.waitForFunction(() => typeof window.escutar === 'function')
  await page.evaluate(() => escutar())
  assert.deepEqual(await page.evaluate(() => reproduzidos), [])
  assert.deepEqual(pedidos, [])
  for (const arquivo of [null, '/sons/gato-miado.mp3', '/sons/bichos/passo-1.mp3']) {
    await page.evaluate(url => { window.arquivo = url; window.reproduzidos = [] }, arquivo)
    await page.getByRole('button').click()
    await page.waitForFunction(() => window.erro || reproduzidos.some(tomada => tomada.fim > 0), null, { timeout: 15000 })
    const resultado = await page.evaluate(() => ({ erro: window.erro, sons: reproduzidos }))
    assert.equal(resultado.erro, undefined)
    assert.equal(resultado.sons.length, 1)
    const [som] = resultado.sons
    if (arquivo) assert.equal(som.path, arquivo)
    else assert.match(som.path, /^\/sons\/foley\/ronrom-[12]\.mp3$/)
    assert.ok(som.iniciou && som.fim > 0.05, JSON.stringify(som))
  }
  assert.ok(pedidos.every(url => url.endsWith('.mp3')))
})
