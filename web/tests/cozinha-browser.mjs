// node --test tests/cozinha-browser.mjs (COZINHA_BROWSER=webkit para WebKit)
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { build, preview } from 'vite'
import { startApi } from './disposable-api.mjs'

test('cozinha pelo botão de próximo passo, em dois perfis e no clássico', { timeout: 240000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const dir = await mkdtemp(path.join(tmpdir(), 'casal-cozinha-ui-'))
  let api, app, browser
  try {
    api = await startApi(dir)
    const outDir = path.join(dir, 'app')
    await build({ root, logLevel: 'error', build: { outDir } })
    app = await preview({ root, logLevel: 'error', build: { outDir }, preview: {
      host: '127.0.0.1', port: 0, proxy: { '/api': api.api, '/ws': { target: api.api, ws: true } },
    } })
    const baseURL = 'http://127.0.0.1:' + app.httpServer.address().port
    browser = process.env.COZINHA_BROWSER === 'webkit'
      ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
    const erros = []
    async function abrir(slug, width) {
      const context = await browser.newContext({ baseURL, viewport: { width, height: 740 }, serviceWorkers: 'block' })
      const login = await context.request.post('/api/auth/login', { data: { slug, password: 'teste-' + slug } })
      assert.ok(login.ok())
      await context.addInitScript(token => {
        localStorage.setItem('casal.token', token)
        localStorage.setItem('casal:cozinha-vista', '2d')
      }, (await login.json()).token)
      const page = await context.newPage()
      page.on('pageerror', e => erros.push(e.message))
      page.setDefaultTimeout(30000)
      await page.goto('/jogos', { waitUntil: 'domcontentloaded', timeout: 90000 })
      await page.getByRole('button', { name: 'Cozinha', exact: true }).click()
      return page
    }
    const ele = await abrir('ele', 320), ela = await abrir('ela', 390)
    assert.ok(await ele.getByLabel('Tranquilo', { exact: true }).isChecked())
    const miniatura = ele.getByRole('img', { name: 'O bistrô da Cozinha do Amor' })
    assert.ok(await miniatura.evaluate(async img => {
      await img.decode()
      return img.naturalWidth > 0 && img.getBoundingClientRect().width <= innerWidth
    }))
    const sozinho = ele.getByRole('button', { name: 'Jogar sozinho' })
    await sozinho.click({ trial: true })  // visível e alcançável por toque a 320 px
    await ele.getByRole('button', { name: 'Cozinhar a dois' }).click()
    await Promise.all([ele, ela].map(p => p.locator('.cozinha-canvas').waitFor()))
    const lados = new Set()
    let entregou = false
    for (let i = 0; i < 18 && !entregou; i++) {
      // Só quem recebeu a vez pode disparar a sugestão. O outro acompanha por WS.
      const vez = await Promise.any([ele, ela].map(async page => {
        const acao = page.locator('.cozinha-guia button:enabled')
        await acao.waitFor()
        return { page, acao }
      }))
      const { page, acao } = vez
      const [resposta] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/acao') && r.request().method() === 'POST'),
        acao.click(),
      ])
      const v = (await resposta.json()).partida
      assert.equal(v.recusado, undefined, v.recusado)
      assert.equal(resposta.request().postDataJSON().lado, v.meu_lado)
      lados.add(v.meu_lado)
      entregou = v.entregues === 1
      if (!entregou) {
        // A mesma jogada já precisa ter chegado ao segundo perfil antes do próximo toque.
        const aguardando = v.dica?.esperar || v.cozinheiros[v.dica?.lado]?.chega_ms > v.agora_ms
        const texto = v.dica?.texto
        await Promise.all([ele, ela].map(p => p.waitForFunction(({ texto, aguardando }) => {
          const botao = document.querySelector('.cozinha-guia button')
          return botao && (botao.textContent.includes(texto) || (aguardando && botao.disabled))
        }, { texto, aguardando })))
      }
    }
    assert.ok(entregou)
    assert.deepEqual([...lados].sort(), ['p1', 'p2'])
    for (const page of [ele, ela]) {
      await page.getByText('1/4 entregues', { exact: true }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await ele.getByRole('button', { name: 'Encerrar' }).click()
    await Promise.all([ele, ela].map(p => p.getByText('+35', { exact: true }).waitFor()))
    await ele.getByRole('button', { name: 'Fechar', exact: true }).click()
    await ele.getByLabel('Clássico', { exact: true }).check()
    await ele.getByRole('button', { name: 'Jogar sozinho' }).click()
    await ele.locator('.cozinha-hud').getByText('Clássico').waitFor()
    await ele.locator('.cozinha-guia button:enabled').click()
    await ele.getByRole('button', { name: 'Encerrar' }).click()
    await ele.getByText('Fim do expediente', { exact: true }).waitFor()
    assert.deepEqual(erros, [])
  } finally {
    await browser?.close()
    await app?.close()
    await api?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  }
})
