import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('./', import.meta.url))
const executablePath = [
  process.env.LOT_TEST_BROWSER, chromium.executablePath(),
  process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(p => p && existsSync(p))

test('efeitos nos cinco GLBs em quatro direções, luzes, redução de movimento e descarte WebGL', {
  skip: !executablePath && 'Defina LOT_TEST_BROWSER para testar WebGL', timeout: 120000,
}, async t => {
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'fixture-vite-'))
  const server = await createServer({ root, cacheDir, configFile: false, logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    optimizeDeps: { include: ['three', 'three/addons/loaders/GLTFLoader.js'], entries: ['tests/lot-fixture-proofs.js'] },
  })
  t.after(async () => { await server.close(); await rm(cacheDir, { recursive: true, force: true }) })
  await server.listen()
  const browser = await chromium.launch({ executablePath, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1152, height: 480 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  await page.route('**/fixture-proof.html', route => route.fulfill({ contentType: 'text/html',
    body: '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><body style="margin:0"><canvas></canvas></body>' }))
  await page.goto(server.resolvedUrls.local[0] + 'fixture-proof.html')
  const stats = await page.evaluate(async () => {
    const { createProof } = await import('/tests/lot-fixture-proofs.js')
    window.proof = await createProof(document.querySelector('canvas'))
    return window.proof.verify()
  })
  assert.ok(stats.enabledCalls - stats.originalCalls <= 8, JSON.stringify(stats))
  for (const on of [false, true]) {
    await page.evaluate(value => window.proof.show(value), on)
    if (process.env.LOT_FIXTURE_SHOTS) {
      await mkdir(process.env.LOT_FIXTURE_SHOTS, { recursive: true })
      await page.locator('canvas').screenshot({ path: path.join(process.env.LOT_FIXTURE_SHOTS, on ? 'ligados.png' : 'desligados.png') })
    }
  }
  const { baseline, restored, final, rendererTextures } = await page.evaluate(() => window.proof.cleanup())
  assert.deepEqual(restored, baseline)
  assert.deepEqual(final, { geometries: 0, textures: rendererTextures })
  assert.deepEqual(errors, [])
  t.diagnostic(JSON.stringify({ ...stats, restored, final }))
})
