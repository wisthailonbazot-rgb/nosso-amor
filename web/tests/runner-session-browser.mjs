import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as socket } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright'
import { createServer } from 'vite'

test('corrida inteira com API real, energia e prêmio gravados uma vez', { timeout: 110000 }, async () => {
  const web = fileURLToPath(new URL('../', import.meta.url)),
    backend = path.resolve(web, '../backend')
  const temp = await mkdtemp(path.join(tmpdir(), 'casal-runner-'))
  const portProbe = socket()
  portProbe.listen(0, '127.0.0.1')
  await once(portProbe, 'listening')
  const port = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const api = 'http://127.0.0.1:' + port
  const python =
    process.env.HOUSE_TEST_PYTHON ||
    path.join(backend, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const child = spawn(
    python,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port), '--log-level', 'error'],
    {
      cwd: backend,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        ...process.env,
        DATABASE_URL: 'sqlite:///' + path.join(temp, 'test.db'),
        STORAGE_DIR: path.join(temp, 'media'),
        USER_A_SLUG: 'ele',
        USER_A_NAME: 'Ele',
        USER_A_PASSWORD: 'teste-local',
        USER_B_SLUG: 'ela',
        USER_B_NAME: 'Ela',
        USER_B_PASSWORD: 'teste-local',
        JWT_SECRET: 'somente-banco-temporario',
        VAPID_PUBLIC_KEY: '',
        VAPID_PRIVATE_KEY: ''
      }
    }
  )
  let browser, vite
  try {
    for (let i = 0; i < 450; i++) {
      if (
        await fetch(api + '/api/health')
          .then((r) => r.ok)
          .catch(() => false)
      )
        break
      if (child.exitCode !== null) throw Error('API temporária encerrou antes de iniciar')
      await delay(100)
    }
    const login = await fetch(api + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'ele', password: 'teste-local' })
    })
    assert.equal(login.status, 200)
    const { token } = await login.json()
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    const chosen = await fetch(api + '/api/pet/choose', {
      method: 'POST',
      headers,
      body: JSON.stringify({ species: 'cachorro', name: 'Juca' })
    })
    assert.ok([200, 409].includes(chosen.status))
    const before = (await (await fetch(api + '/api/pet', { headers })).json()).pet
    const wallet = async () => (await (await fetch(api + '/api/wallet/history', { headers })).json())
    const balanceBefore = (await wallet()).balance
    vite = await createServer({
      root: web,
      logLevel: 'error',
      cacheDir: path.join(temp, 'cache'),
      server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': api, '/ws': { target: api, ws: true } } }
    })
    await vite.listen()
    browser = await chromium.launch({
      channel: 'chrome',
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    })
    const page = await browser.newPage({ ...devices['Pixel 7'], deviceScaleFactor: 1, serviceWorkers: 'block' })
    await page.addInitScript((value) => localStorage.setItem('casal.token', value), token)
    await page.goto(vite.resolvedUrls.local[0] + 'jogos')
    await page.getByRole('link', { name: 'Corrida', exact: true }).tap()
    await page.locator('.runner-frame canvas[data-render="3d"]').waitFor()
    await page.getByRole('link', { name: 'Voltar ao fliperama' }).waitFor()
    const posted = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/pet/game')) posted.push(r.postDataJSON())
    })
    await page.getByRole('button', { name: 'Começar a corrida' }).tap()
    // Deterministic sequence of collectibles followed by low hazards. Score,
    // collisions and result submission all use the normal live game loop.
    await page.evaluate(() => {
      Math.random = () => 0.18
    })
    await page.locator('.runner-frame').press('ArrowUp')
    await page.waitForFunction(
      () => parseInt(document.querySelector('.runner-frame .game-hud strong').textContent) > 0,
      {},
      { timeout: 45000 }
    )
    await page.getByRole('button', { name: 'Pausar corrida' }).tap()
    await page.getByText('Corrida pausada').waitFor()
    await page.getByRole('button', { name: 'Continuar corrida' }).tap()
    await page.evaluate(() => {
      Math.random = () => 0.55
    })
    const response = await page.waitForResponse(
      (r) => r.url().endsWith('/api/pet/game') && r.request().method() === 'POST',
      { timeout: 45000 }
    )
    assert.equal(response.status(), 200)
    const result = await response.json()
    await page.locator('.notice.ok').waitFor()
    assert.equal(posted.length, 1)
    assert.ok(posted[0].match_id && posted[0].duration_ms >= 5000)
    assert.equal(posted[0].game, 'corrida')
    assert.equal(result.score, posted[0].score)
    assert.equal(result.duration_ms, posted[0].duration_ms)
    assert.equal(result.pet.stats.energy, before.stats.energy - 10)
    assert.ok(result.coins > 0)
    const persisted = (await (await fetch(api + '/api/pet', { headers })).json()).pet
    assert.equal(persisted.stats.energy, result.pet.stats.energy)
    const history = await wallet()
    assert.equal(history.balance, balanceBefore + result.coins)
    assert.equal(history.items.filter(item => item.source === 'minigame').length, 1)
    console.log(
      'Corrida confirmada pela API:',
      JSON.stringify({
        score: result.score,
        duration_ms: result.duration_ms,
        coins: result.coins,
        energy: persisted.stats.energy
      })
    )
  } finally {
    await browser?.close()
    await vite?.close()
    if (child.exitCode === null) {
      const exit = once(child, 'exit')
      child.kill()
      await exit
    }
    await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
  }
})
