import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, webkit } from 'playwright'
import { createServer } from 'vite'

let server, browser, origin
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('.', import.meta.url)),
    configFile: false,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
    plugins: [{
      name: 'bancada-de-rede',
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.url === '/bancada') return res.end('<!doctype html><title>Teste de rede</title>')
          if (req.url === '/api/me') {
            res.writeHead(503, { 'Content-Type': 'application/json' })
            return res.end('{"detail":"Bancada sem conexão"}')
          }
          if (!['/resposta-lenta', '/sessao', '/sessao-expirada'].includes(req.url)) return next()
          res.setHeader('Content-Type', 'application/json')
          if (req.url === '/sessao') {
            return res.end(JSON.stringify({ autenticada: req.headers.authorization === 'Bearer token-de-teste' }))
          }
          if (req.url === '/sessao-expirada') res.statusCode = 401
          res.write('{"ok":')
          const finish = setTimeout(() => res.end('true}'), 550)
          res.once('close', () => clearTimeout(finish))
        })
      },
    }],
  })
  await server.listen()
  origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = process.env.API_TEST_WEBKIT ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
})
after(async () => { await browser?.close(); await server?.close() })

async function isolated(run) {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await page.goto(origin + '/bancada')
    return await page.evaluate(run)
  } finally {
    await context.close()
  }
}

test('login e saída funcionam na aba quando o navegador recusa gravar a sessão', async () => {
  const result = await isolated(async () => {
    const { api, getToken, setToken } = await import('/src/api.js')
    localStorage.setItem('casal.token', 'identidade-antiga')
    Storage.prototype.setItem = Storage.prototype.removeItem = () => { throw new DOMException('Teste', 'QuotaExceededError') }
    setToken('token-de-teste')
    const authenticated = (await api.get('/sessao')).autenticada
    setToken('')
    return { authenticated, signedOut: getToken() === '', previousOnDisk: localStorage.getItem('casal.token') === 'identidade-antiga' }
  })
  assert.deepEqual(result, { authenticated: true, signedOut: true, previousOnDisk: true })
})

test('o prazo de rede cobre o corpo JSON e funciona junto do cancelamento de navegação', async () => {
  const result = await isolated(async () => {
    const { api } = await import('/src/api.js')
    const outcomes = []
    for (const external of [false, true]) {
      try {
        await api.get('/resposta-lenta', { timeoutMs: 90, signal: external ? new AbortController().signal : undefined })
        outcomes.push('recebeu depois do prazo')
      } catch (err) {
        outcomes.push([err.status, err.message.includes('demorou')])
      }
    }
    const controller = new AbortController()
    const slow = api.get('/resposta-lenta', { signal: controller.signal, timeoutMs: 3000 })
    setTimeout(() => controller.abort(), 40)
    let cancelled
    try { await slow } catch (err) { cancelled = err.status }
    const nextRequest = await api.get('/sessao')
    return { outcomes, cancelled, recovered: nextRequest.autenticada === false }
  })
  assert.deepEqual(result, { outcomes: [[0, true], [0, true]], cancelled: 0, recovered: true })
})

test('um 401 atrasado da sessão anterior preserva o login novo', async () => {
  const result = await isolated(async () => {
    const { api, getToken, setToken } = await import('/src/api.js')
    setToken('anterior')
    const expired = api.get('/sessao-expirada').catch(err => err.status)
    setToken('token-de-teste')
    return { status: await expired, preserved: getToken() === 'token-de-teste' }
  })
  assert.deepEqual(result, { status: 401, preserved: true })
})

test('ao abrir sem rede o perfil em cache pertence à sessão atual', async () => {
  const result = await isolated(async () => {
    const { setToken } = await import('/src/api.js')
    const { useStore } = await import('/src/store.js')
    const cached = { user: { id: 7 }, partner: { id: 11 }, balance: 50 }
    localStorage.setItem('casal.me.v1', JSON.stringify(cached))
    const select = async id => {
      const claims = btoa(JSON.stringify({ sub: String(id) }))
      setToken('teste.' + claims + '.teste')
      await useStore.getState().boot()
      return useStore.getState().user?.id ?? null
    }
    return [await select(11), await select(7)]
  })
  assert.deepEqual(result, [null, 7])
})
