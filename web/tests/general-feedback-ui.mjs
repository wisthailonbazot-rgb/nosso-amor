import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './disposable-api.mjs'

test('login, avisos e recuperação de tela preservam as ações sem expor o erro', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'casal-feedback-ui-'))
  const backend = await startApi(dir)
  let browser, server
  try {
    server = await createServer({ cacheDir: path.join(dir, 'vite'), logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, proxy: {
        '/api': backend.api, '/ws': { target: backend.api.replace('http:', 'ws:'), ws: true },
      } } })
    await server.listen()
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port
    browser = await chromium.launch({ channel: 'chrome' })
    const page = await browser.newPage({ serviceWorkers: 'block' })
    page.setDefaultTimeout(12000)
    const internal = 'Traceback /api/privado?token=credencial-interna'
    const clean = async () => assert.doesNotMatch(await page.locator('body').innerText(),
      /Traceback|credencial-interna|\/api\/|TypeError|Objects are not valid|\[object Object\]/)
    await page.goto(origin + '/avisos')
    await page.getByRole('button', { name: 'Ele', exact: true }).click()
    await page.getByLabel('Senha', { exact: true }).fill('teste-ele')
    const login = page.getByRole('button', { name: 'Entrar', exact: true })
    await page.route('**/api/auth/login', r => r.fulfill({ status: 502, contentType: 'text/html', body: internal }))
    await login.click()
    await page.getByText(/Não foi possível concluir agora/).waitFor()
    await clean()
    await page.unroute('**/api/auth/login')
    await page.route('**/api/notifications', r => r.fulfill({ status: 422, json: { detail: [{ input: internal }] } }))
    await login.click()
    await page.getByRole('alert').getByText('Não foi possível carregar os avisos.').waitFor()
    await clean()
    await page.unroute('**/api/notifications')
    // An invalid render value reaches React's real error boundary.
    await page.route('**/api/notifications', r => r.fulfill({ json: { items: [
      { id: 1, kind: 'geral', title: { [internal]: 'invalid' } },
    ] } }))
    await page.getByRole('button', { name: 'Tentar novamente' }).click()
    await page.getByRole('heading', { name: 'Não foi possível abrir esta tela' }).waitFor()
    await clean()
    await page.unroute('**/api/notifications')
    await page.getByRole('button', { name: 'Tentar de novo' }).click()
    await page.getByRole('heading', { name: 'Avisos', exact: true }).waitFor()
    await page.getByText('Nenhum aviso por aqui ainda.').waitFor()
    await clean()

    await page.route('**/api/tasks', r => r.fulfill({ status: 500, json: { detail: internal } }))
    await page.goto(origin + '/tarefas')
    await page.getByRole('alert').waitFor()
    await clean()
    await page.unroute('**/api/tasks')
    await page.getByRole('button', { name: 'Tentar novamente' }).click()
    await page.getByRole('heading', { name: 'Tarefas' }).waitFor()

    for (const route of ['/perfil', '/nos', '/mais', '/datas', '/perfil/avatar']) {
      await page.goto(origin + route)
      await page.getByRole('heading', { level: 1 }).waitFor()
      await clean()
    }

    await page.goto(origin + '/chat')
    const composer = page.getByPlaceholder('mensagem')
    await composer.fill('O texto que escrevi continua aqui')
    await page.route('**/api/chat', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 422, json: { detail: [{ msg: internal }] } })
      : route.continue())
    await composer.press('Enter')
    await page.getByText('Confira os dados informados e tente novamente.').waitFor()
    assert.equal(await composer.inputValue(), 'O texto que escrevi continua aqui')
    await clean()
  } finally {
    await browser?.close()
    await server?.close()
    await backend.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
})

test('aviso do aparelho descarta carga ilegível e conserva a mensagem do casal', async () => {
  let push
  const shown = []
  const self = {
    addEventListener(event, fn) { if (event === 'push') push = fn },
    registration: {
      async showNotification(title, options) { shown.push([title, options.body]) },
    },
  }
  vm.runInNewContext(await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'), { self })
  for (const raw of ['Traceback /api/interno?token=segredo', 'null',
    JSON.stringify({ title: 'Novo recado', body: 'Nos vemos às oito?' })]) {
    let delivered
    push({ data: { json: () => JSON.parse(raw), text: () => raw }, waitUntil(work) { delivered = work } })
    await delivered
  }
  assert.deepEqual(shown, [['Nosso app', ''], ['Nosso app', ''], ['Novo recado', 'Nos vemos às oito?']])
})
