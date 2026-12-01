/** node tests/pet-routines-browser.mjs (from web). Uses a disposable live backend. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const web = fileURLToPath(new URL('../', import.meta.url))
const backend = resolve(web, '../backend')
const temp = await mkdtemp(join(tmpdir(), 'pet-routines-browser-'))
const python = process.env.PET_TEST_PYTHON || join(backend, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const bootstrap = `
import os, socket, uvicorn
from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from app.main import app as game
from app.db import SessionLocal
from app.models import Pet
@game.on_event("startup")
def residents():
    with SessionLocal.begin() as db:
        pet = db.get(Pet, 1)
        pet.name, pet.species, pet.active = "Amora", "gato", True
        db.add(Pet(name="Pingo", species="coelho", room_code="sala"))
app = FastAPI(lifespan=game.router.lifespan_context)
@app.get("/qa-panel", response_class=HTMLResponse)
def panel():
    return '''<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/panel.css"><style>body{display:block;padding:12px}#root{max-width:540px;margin:0 auto}</style><main id="root"></main><script src="/panel.js"></script></html>'''
build_dir = os.environ.get("PET_ROUTINE_WEB_BUILD")
if build_dir:
    dist = Path(build_dir)
    for folder in ("assets", "modelos", "cenarios", "sons", "fonts"):
        if (dist/folder).is_dir():
            app.mount("/"+folder, StaticFiles(directory=dist/folder), name="test-"+folder)
    @app.get("/casa")
    @app.get("/pet")
    def integrated_screen():
        return FileResponse(dist/"index.html")
app.mount("/", game)
sock = socket.socket()
sock.bind(("127.0.0.1", 0))
print(f"PORT={sock.getsockname()[1]}", flush=True)
uvicorn.Server(uvicorn.Config(app, log_level="warning")).run(sockets=[sock])
`
const child = spawn(python, ['-u', '-c', bootstrap], {
  cwd: backend, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
    DATABASE_URL: 'sqlite:///' + join(temp, 'routines.db').replaceAll('\\', '/'),
    STORAGE_DIR: temp, USER_A_SLUG: 'lia', USER_B_SLUG: 'rui',
    USER_A_NAME: 'Lia', USER_B_NAME: 'Rui', USER_A_PASSWORD: 'somente-teste-1', USER_B_PASSWORD: 'somente-teste-2',
  },
})
let browser
const exit = once(child, 'exit')
try {
  let origin
  let logs = ''
  child.stderr.on('data', chunk => { logs += chunk })
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith('PORT=')) { origin = 'http://127.0.0.1:' + line.slice(5); break }
  }
  assert.ok(origin, logs)
  for (let i = 0; i < 100; i++) {
    if (await fetch(origin + '/api/health').then(r => r.ok).catch(() => false)) break
    if (child.exitCode !== null) throw Error(logs)
    await new Promise(r => setTimeout(r, 100))
  }
  const output = await build({
    stdin: { contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { useStore } from './src/store.js'
      import PetRoutinePanel from './src/components/PetRoutinePanel.jsx'
      import './src/styles.css'
      window.sceneEvents = []
      useStore.getState().connect()
      const room = new URLSearchParams(location.search).get('room')
      createRoot(document.getElementById('root')).render(<PetRoutinePanel roomCode={room} onActivity={r => window.sceneEvents.push(r)}/>)
    `, loader: 'jsx', resolveDir: web }, absWorkingDir: web, outfile: 'panel.js', write: false,
    bundle: true, jsx: 'automatic', external: ['/fonts/*', '/cenarios/*', '/cartas/*'],
    define: { 'import.meta.env.VITE_API_URL': '""', 'process.env.NODE_ENV': '"production"' },
  })
  browser = await chromium.launch({ channel: process.env.PET_TEST_BROWSER || 'chrome',
    args: ['--enable-unsafe-swiftshader'] })
  const errors = []
  async function pageFor(slug, password, room, width) {
    const ctx = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' })
    const login = await ctx.request.post(origin + '/api/auth/login', { data: { slug, password } })
    assert.equal(login.status(), 200)
    const { token } = await login.json()
    await ctx.addInitScript(token => localStorage.setItem('casal.token', token), token)
    const page = await ctx.newPage()
    page.on('pageerror', err => errors.push(err.message))
    page.setDefaultTimeout(7500)
    for (const ext of ['js', 'css']) {
      await page.route('**/panel.' + ext, route => route.fulfill({ contentType: ext === 'js' ? 'text/javascript' : 'text/css',
        body: output.outputFiles.find(f => f.path.endsWith('.' + ext)).text }))
    }
    await page.route('**/fonts/*', async route => {
      const name = basename(new URL(route.request().url()).pathname)
      await route.fulfill({ contentType: name.endsWith('css') ? 'text/css' : 'font/woff2', body: await readFile(join(web, 'public/fonts', name)) })
    })
    await page.goto(origin + '/qa-panel' + (room ? '?room=' + room : ''))
    await page.getByRole('heading', { name: 'Cantinho do pet' }).waitFor()
    return page
  }
  async function capture(page, filename) {
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'horizontal overflow')
    if (process.env.PET_ROUTINE_SCREENSHOTS) {
      await mkdir(process.env.PET_ROUTINE_SCREENSHOTS, { recursive: true })
      await page.locator('.pr-panel').screenshot({ path: join(process.env.PET_ROUTINE_SCREENSHOTS, filename) })
    }
  }
  const a = await pageFor('lia', 'somente-teste-1', 'sala', 390)
  const b = await pageFor('rui', 'somente-teste-2', null, 760)
  await a.getByText(/Como liberar outras rotinas/).click()
  await a.getByText(/Coloque uma caixa de brinquedos/).waitFor()
  await capture(a, 'cantinho-sala.png')
  await a.getByRole('button', { name: 'Montar cantinho' }).click()
  await a.getByText(/Cantinho montado/).waitFor()
  await b.getByText(/\+2 alegria pelo cantinho/).waitFor()
  await a.getByRole('button', { name: 'Companhia', exact: true }).click()
  await a.getByRole('button', { name: 'Começar com Amora' }).click()
  await b.getByRole('button', { name: 'Concluir atividade' }).waitFor()
  await a.reload()
  await a.waitForFunction(() => window.sceneEvents?.some(e => e.status === 'active'))
  const started = await a.evaluate(() => window.sceneEvents.find(e => e.status === 'active'))
  assert.equal(started.pet_id, 1)
  assert.equal(started.item_code, null)
  const immediatelyAvailable = await a.getByRole('button', { name: 'Concluir atividade' }).isEnabled()
  assert.equal(immediatelyAvailable, true)
  await capture(b, 'rotina-em-andamento.png')
  const finish = b.getByRole('button', { name: 'Concluir atividade' })
  await finish.click({ timeout: 15000 })
  await a.getByText('3 pts').waitFor()
  await b.getByText('3 pts').waitFor()
  const done = await a.evaluate(() => window.sceneEvents.find(e => e.status === 'completed'))
  assert.equal(done.id, started.id)
  assert.equal(done.finished_by === done.started_by, false)
  await b.reload()
  await b.getByText('3 pts').waitFor()
  await capture(b, 'vinculo-compartilhado.png')
  await b.getByRole('combobox', { name: 'Escolher bichinho' }).selectOption('2')
  await b.getByText('0 pts').waitFor()
  await b.getByRole('button', { name: 'Começar com Pingo' }).click()
  await b.getByRole('button', { name: 'Encerrar sem bônus' }).click()
  await b.getByText('Atividade encerrada sem bônus.').waitFor()
  await b.getByText('0 pts').waitFor()
  if (process.env.PET_ROUTINE_WEB_BUILD) {
    await a.goto(origin + '/casa')
    await a.getByText('Rotinas de Sala',{exact:true}).click()
    const panel = a.getByRole('region', { name: 'Rotinas do bichinho' })
    await panel.getByRole('button', { name: 'Descanso', exact: true }).click()
    const startedOnScene = a.waitForResponse(r => r.url().endsWith('/api/pet/routines/start') && r.status() === 201)
    await panel.getByRole('button', { name: 'Começar com Amora' }).click()
    const sceneRun = await (await startedOnScene).json()
    await panel.getByRole('button', { name: 'Concluir atividade' }).waitFor()
    const scene = a.locator('.world-viewport')
    if (!await scene.count()) {
      const three = a.getByRole('button', { name: 'Explorar a casa' })
      if (await three.count() === 1) await three.click()
    }
    await scene.scrollIntoViewIfNeeded()
    await scene.locator('canvas').waitFor()
    if (process.env.PET_ROUTINE_SCREENSHOTS) {
      // Captura após a caminhada, durante a pose e antes de o outro perfil concluir.
      await a.waitForFunction(start => Date.now() >= Date.parse(start) + 8000, sceneRun.started_at, { timeout: 10000 })
      await scene.screenshot({ path: join(process.env.PET_ROUTINE_SCREENSHOTS, 'descanso-na-casa.png') })
    }
    await b.goto(origin + '/pet')
    const care = b.getByRole('region', { name: 'Rotinas do bichinho' })
    await care.getByRole('button', { name: 'Concluir atividade' }).click({ timeout: 26000 })
    await panel.getByText('6 pts').waitFor()
    await care.getByText('6 pts').waitFor()
    console.log('OK · Telas /casa e /pet com a cena renderizada e o mesmo descanso concluído.')
  }
  assert.deepEqual(errors, [])
  console.log('OK · Chrome, dois perfis, montagem com peças iniciais, WebSocket, recarga, conclusão e vínculo individual.')
} finally {
  await browser?.close()
  child.kill()
  await exit
  if (dirname(resolve(temp)) === resolve(tmpdir()) && basename(temp).startsWith('pet-routines-browser-')) {
    await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  }
}
