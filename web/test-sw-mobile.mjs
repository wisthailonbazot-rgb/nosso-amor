import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { chromium, webkit } from 'playwright'

const sw = await readFile(new URL('./public/sw.js', import.meta.url), 'utf8')
const loader = await readFile(new URL('./src/world/modelFetch.js', import.meta.url), 'utf8')
const cacheName = /const CACHE = '(casal-v\d+)'/.exec(sw)[1]
const js = '/assets/entry-cache.js'
const css = '/assets/entry-cache.css'
const boot = '/assets/boot-8e11ABc0.js'
const shell = '<!doctype html><title>Casal íntegro</title><p>Casal íntegro</p><script src="' + boot + '"></script><template><script src="' + js +
  '"></script><link href="' + css + '" rel="stylesheet"></template>'
const good = new Map([['/index.html', shell], [boot, 'window.versaoDoTeste = 1'], [js, 'window.entrou = "íntegro"'], [css, 'body { color: green }']])

const motor = process.env.SW_MOBILE_BROWSER || 'chrome'
// Instrumentação exclusiva do servidor de teste. A rota, os bytes e o atraso
// são os mesmos para a página controlada, a página sem worker e o fetch
// iniciado e abortado dentro do worker; somente o dono do sinal muda.
const diagPath = '/modelos/ensaio-pre-header.glb'
const diagWorker = `
  let diagController, diagSignal
  self.addEventListener('fetch', e => {
    if (new URL(e.request.url).pathname === '${diagPath}') diagSignal = e.request.signal
  })
  self.addEventListener('message', e => {
    if (e.data === 'qa-sinal') e.ports[0].postMessage(diagSignal?.aborted ?? null)
    if (e.data === 'qa-abortar') {
      diagController.abort()
      e.ports[0].postMessage(true)
    }
    if (e.data !== 'qa-baixar') return
    diagController = new AbortController()
    e.waitUntil((async () => {
      try {
        const r = await fetch('${diagPath}', {signal:diagController.signal})
        await r.arrayBuffer()
        e.ports[0].postMessage('completo')
      } catch (error) { e.ports[0].postMessage(error.name) }
    })())
  })
`
test('worker instalado com rede móvel interrompida em ' + motor, { timeout: 150000 }, async t => {
  const routes = new Map(), counts = new Map()
  routes.set('/qa/modelFetch.js', (_req, res) => res.end(loader))
  const falha = (_req, res) => res.writeHead(503).end('indisponível')
  routes.set('/sem-rede.html', falha)
  const originalWorker = diagWorker + sw
  let worker = originalWorker
  const atualizacao = []
  let observarAtualizacao = false
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname
    counts.set(path, (counts.get(path) || 0) + 1)
    if (observarAtualizacao) res.on('finish', () => atualizacao.push([path, res.statusCode]))
    res.setHeader('Cache-Control', 'no-store')
    const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css'
      : path.endsWith('.html') || path === '/control' ? 'text/html; charset=utf-8' : 'application/octet-stream'
    res.setHeader('Content-Type', type)
    if (routes.has(path)) return routes.get(path)(req, res)
    res.end(path === '/sw.js' ? worker : good.get(path) || (path === '/control' ? '<title>Controle</title>' : 'ok'))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = 'http://127.0.0.1:' + server.address().port
  const browser = motor === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  t.after(() => browser.close())
  const context = await browser.newContext()
  const control = await context.newPage()
  await control.goto(base + '/control')
  await control.evaluate(async ({js, css}) => {
    const other = await caches.open('outro-aplicativo')
    for (const path of ['/index.html', js, css, '/assets/apenas-alheio.js']) {
      await other.put(path, new Response('CACHE ALHEIO'))
    }
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    await navigator.serviceWorker.ready
  }, {js, css})
  await control.waitForFunction(() => !!navigator.serviceWorker.controller)
  function cached(path, name = cacheName) {
    return control.evaluate(async ({ path, name }) => (await caches.match(path, { cacheName: name }))?.text(), {path, name})
  }
  async function fetchResult(path) {
    return control.evaluate(async path => {
      const start = performance.now()
      try {
        const response = await fetch(path)
        return { body: await response.text(), status: response.status, ms: Math.round(performance.now() - start) }
      } catch (err) { return { error: err.name, ms: Math.round(performance.now() - start) } }
    }, path)
  }
  async function navigate(path) {
    const page = await context.newPage()
    const assets = []
    page.on('response', r => {
      if (new URL(r.url()).pathname.startsWith('/assets/')) assets.push([new URL(r.url()).pathname, r.status(), r.fromServiceWorker()])
    })
    const start = performance.now()
    try {
      await page.goto(base + path, { waitUntil: 'load', timeout: 18000 })
      return { body: await page.locator('body').innerText(), versao: await page.evaluate(() => window.versaoDoTeste), assets,
        ms: Math.round(performance.now() - start) }
    } catch (err) { return { error: err.message, ms: Math.round(performance.now() - start) } }
    finally { await page.close() }
  }

  await t.test('compara cancelamento anterior aos cabeçalhos com e sem intermediação', async () => {
    const semWorker = await browser.newContext({ serviceWorkers: 'block' })
    try {
      const direta = await semWorker.newPage()
      await direta.goto(base + '/control')
      assert.equal(await direta.evaluate(() => !!navigator.serviceWorker.controller), false)
      for (const modo of ['sem worker', 'worker explícito', 'carregador', 'página controlada']) {
        const page = modo === 'sem worker' ? direta : control
        let recebeu, fechou, liberarCabecalhos
        const recebido = new Promise(resolve => recebeu = resolve)
        const fechado = new Promise(resolve => fechou = resolve)
        routes.set(diagPath, (_req, res) => {
          const inicio = performance.now()
          const bloco = Buffer.alloc(16384)
          let enviados = 0, partes
          recebeu()
          let headers
          liberarCabecalhos = () => {
            if (!res.destroyed) headers = setTimeout(enviar, 700)
          }
          function enviar() {
            res.writeHead(200, { 'Content-Length': bloco.length * 16 })
            partes = setInterval(() => {
              enviados += bloco.length
              if (enviados === bloco.length * 16) res.end(bloco)
              else res.write(bloco)
            }, 60)
          }
          res.on('close', () => {
            clearTimeout(headers); clearInterval(partes)
            fechou({ enviados, completo: res.writableFinished, ms: Math.round(performance.now() - inicio) })
          })
        })
        const pedido = page.evaluate(async ({modo, path}) => {
          if (modo === 'worker explícito') {
            const canal = new MessageChannel()
            navigator.serviceWorker.controller.postMessage('qa-baixar', [canal.port2])
            return new Promise(resolve => { canal.port1.onmessage = e => resolve(e.data) })
          }
          window.diagCtrl = new AbortController()
          const baixar = modo === 'carregador' ? (await import('/qa/modelFetch.js')).fetchModel : fetch
          try { await (await baixar(path, { signal:diagCtrl.signal })).arrayBuffer(); return 'completo' }
          catch (e) { return e.name }
        }, {modo, path:diagPath})
        await recebido
        await page.evaluate(modo => {
          if (modo === 'worker explícito') {
            const canal = new MessageChannel()
            navigator.serviceWorker.controller.postMessage('qa-abortar', [canal.port2])
            return new Promise(resolve => { canal.port1.onmessage = () => resolve() })
          }
          else diagCtrl.abort()
        }, modo)
        // O relógio do servidor só libera os headers após a chamada a abort(),
        // mesmo quando o navegador de CI demora para escalonar a página.
        liberarCabecalhos()
        const resultado = await pedido
        const rede = await fechado
        let sinal
        if (modo === 'página controlada') sinal = await page.evaluate(() => {
          const canal = new MessageChannel()
          navigator.serviceWorker.controller.postMessage('qa-sinal', [canal.port2])
          return new Promise(resolve => { canal.port1.onmessage = e => resolve(e.data) })
        })
        console.log(motor, modo, {resultado, sinal, ...rede})
        assert.equal(resultado, 'AbortError')
        // A API nativa do WK/Windows pode deixar de propagar o sinal da página
        // ao fetch event. Aceita também uma futura correção do próprio motor.
        if (rede.completo && modo === 'página controlada') {
          assert.equal(motor, 'webkit')
          assert.equal(sinal, false)
        } else {
          assert.equal(rede.completo, false)
          assert.ok(rede.enviados < 262144)
        }
      }
    } finally { await semWorker.close() }
  })
  // O servidor encerra o ensaio depois do prazo real do worker; o temporizador
  // de segurança nunca oferece uma resposta completa para a aplicação.
  function hold(limit) {
    return (_req, res) => {
      res.writeHead(200, { 'Content-Length': 65536 })
      res.write('INCOMPLETO')
      const timer = setTimeout(() => res.destroy(), limit + 3200)
      res.on('close', () => clearTimeout(timer))
    }
  }

  await t.test('casca, JS e CSS têm de chegar inteiros mesmo se a rede entregar só o início', async () => {
    routes.set('/travada.html', hold(6500))
    routes.set(js, hold(9000)); routes.set(css, hold(9000))
    const [nav, script, estilo] = await Promise.all([navigate('/travada.html'), fetchResult(js), fetchResult(css)])
    routes.delete(js); routes.delete(css)
    console.log('Após os cabeçalhos:', { nav, script, estilo })
    assert.equal(nav.body, 'Casal íntegro')
    assert.equal(script.body, good.get(js))
    assert.equal(estilo.body, good.get(css))
    assert.ok(nav.ms >= 6300 && nav.ms < 9500, 'navegação: ' + nav.ms)
    for (const r of [script, estilo]) assert.ok(r.ms >= 8800 && r.ms < 12000, 'asset: ' + r.ms)
    assert.equal(await cached('/index.html'), shell)
    assert.equal(await cached(js), good.get(js))
    assert.equal(await cached(css), good.get(css))
  })

  await t.test('503 não pode servir casca ou bundle de outro aplicativo', async () => {
    routes.set(js, falha); routes.set('/assets/apenas-alheio.js', falha)
    const [nav, script, alheio] = await Promise.all([navigate('/sem-rede.html'), fetchResult(js), fetchResult('/assets/apenas-alheio.js')])
    routes.delete(js)
    console.log('Cache escolhido:', { nav, script, alheio })
    assert.equal(nav.body, 'Casal íntegro')
    assert.equal(script.body, good.get(js))
    assert.equal(alheio.status, 503)
    assert.equal(await cached('/index.html', 'outro-aplicativo'), 'CACHE ALHEIO')
  })

  await t.test('a chave antiga / ainda serve e a ausência de casca local mostra a tela offline', async () => {
    await control.evaluate(async name => {
      const cache = await caches.open(name)
      await cache.put('/', new Response('<p>Casca anterior</p>', {headers:{'Content-Type':'text/html'}}))
      await cache.delete('/index.html')
    }, cacheName)
    try {
      assert.equal((await navigate('/sem-rede.html')).body, 'Casca anterior')
      await control.evaluate(async name => (await caches.open(name)).delete('/'), cacheName)
      assert.match((await navigate('/sem-rede.html')).body, /Sem conexão/)
    } finally {
      await control.evaluate(async ({ name, shell }) => {
        const cache = await caches.open(name)
        await cache.put('/index.html', new Response(shell, {headers:{'Content-Type':'text/html; charset=utf-8'}}))
        await cache.delete('/')
      }, { name:cacheName, shell })
    }
  })

  await t.test('um corpo que perde a conexão no meio também preserva a cópia anterior', async () => {
    const novo = '/assets/nunca-completo.css'
    function truncado(_req, res) {
      res.writeHead(200, { 'Content-Length': 32768 })
      res.write('parcial')
      setTimeout(() => res.destroy(), 80)
    }
    routes.set(css, truncado); routes.set(novo, truncado)
    const [existe, vazio] = await Promise.all([fetchResult(css), fetchResult(novo)])
    routes.delete(css)
    assert.equal(existe.body, good.get(css))
    assert.ok(vazio.error)
    assert.equal(await cached(css), good.get(css))
    assert.equal(await cached(novo), undefined)
  })

  await t.test('HTML e JS que continuam transferindo ultrapassam o prazo e entram íntegros no cache', async () => {
    const chunks = ['/* início */', '/* parte 2 */', '/* parte 3 */', 'window.novo = true']
    function enviarEmPartes(res, partes, intervalo) {
      res.write(partes[0])
      let i = 1
      const timer = setInterval(() => {
        if (i === partes.length - 1) res.end(partes[i])
        else res.write(partes[i++])
      }, intervalo)
      res.on('close', () => clearInterval(timer))
    }
    const html = ['<!doctype html><p>', 'Chegou ', 'a página ', 'inteira</p>']
    routes.set(js, (_req, res) => enviarEmPartes(res, chunks, 3400))
    routes.set('/lenta.html', (_req, res) => enviarEmPartes(res, html, 2500))
    const [result, nav] = await Promise.all([fetchResult(js), navigate('/lenta.html')])
    routes.delete(js)
    console.log('Transferência contínua:', { nav, script:result })
    assert.equal(nav.body, 'Chegou a página inteira')
    assert.ok(nav.ms >= 7300)
    assert.equal(await cached('/index.html'), html.join(''))
    assert.equal(result.body, chunks.join(''))
    assert.ok(result.ms >= 9900)
    await control.waitForFunction(async ({name, js, body}) =>
      (await (await caches.match(js, {cacheName:name}))?.text()) === body, { name:cacheName, js, body:result.body })
    await navigate('/index.html')
  })

  await t.test('arte sob demanda usa um único GET, transmite o primeiro bloco e obedece cancelamento', async t => {
    const path = '/modelos/ensaio.glb'
    const bloco = Buffer.alloc(16384, 65)
    function modelo(_req, res) {
      res.writeHead(200, { 'Content-Length': bloco.length * 16 })
      res.write(bloco)
      let partes = 1
      const timer = setInterval(() => {
        if (++partes === 16) res.end(bloco)
        else res.write(bloco)
      }, 120)
      res.on('close', () => clearInterval(timer))
    }
    routes.set(path, modelo)
    const transferencia = await control.evaluate(async path => {
      const leitor = (await fetch(path)).body.getReader()
      const primeiro = await leitor.read()
      let bytes = primeiro.value.byteLength
      let blocos = 1
      for (;;) {
        const { value, done } = await leitor.read()
        if (done) break
        bytes += value.byteLength
        blocos++
      }
      return { bytes, blocos }
    }, path)
    assert.ok(transferencia.blocos > 1)
    assert.equal(transferencia.bytes, 16 * bloco.length)
    await control.waitForFunction(async ({path, cacheName}) => !!await caches.match(path, {cacheName}), {path, cacheName})
    assert.equal((await fetchResult(path)).body.length, transferencia.bytes)
    assert.equal(counts.get(path), 1)

    const cancelado = '/modelos/abandonado.glb'
    let terminou
    const encerrado = new Promise(resolve => terminou = resolve)
    routes.set(cancelado, (req, res) => {
      res.on('close', () => terminou(res.writableFinished))
      modelo(req, res)
    })
    const cancelamento = await control.evaluate(async url => {
      const ctrl = new AbortController()
      const {fetchModel} = await import('/qa/modelFetch.js')
      const reader = (await fetchModel(url, { signal: ctrl.signal })).body.getReader()
      await reader.read()
      ctrl.abort()
      try { await reader.read(); return 'continuou' } catch (error) { return error.name }
    }, cancelado)
    assert.equal(cancelamento, 'AbortError')
    assert.equal(await encerrado, false, 'a conexão com o servidor deve fechar antes do fim do modelo')
    assert.equal(await cached(cancelado), undefined)
    const indisponivel = '/modelos/ausente.glb'
    routes.set(indisponivel, falha)
    const status = await control.evaluate(async url => {
      const { fetchModel } = await import('/qa/modelFetch.js')
      const r = await fetchModel(url, { signal: new AbortController().signal, priority: 'low' })
      return [r.status, await r.text()]
    }, indisponivel)
    assert.deepEqual(status, [503, 'indisponível'])
    assert.equal(await cached(indisponivel), undefined)

    const pendente = '/modelos/sem-cabecalhos.glb'
    let recebeu, fechou
    const noServidor = new Promise(resolve => recebeu = resolve)
    const fechado = new Promise(resolve => fechou = resolve)
    routes.set(pendente, (req, res) => {
      recebeu()
      const timer = setTimeout(() => modelo(req, res), 600)
      res.on('close', () => { clearTimeout(timer); fechou(res.writableFinished) })
    })
    const pedido = control.evaluate(async url => {
      window.transferencia = new AbortController()
      const {fetchModel} = await import('/qa/modelFetch.js')
      try { await fetchModel(url, {signal: transferencia.signal}); return 'continuou' }
      catch (erro) { return erro.name }
    }, pendente)
    await noServidor
    await control.evaluate(() => transferencia.abort())
    assert.equal(await pedido, 'AbortError')
    await t.test('servidor interrompe inclusive se a página desistiu antes dos cabeçalhos', async () => {
      assert.equal(await fechado, false)
      assert.equal(await cached(pendente), undefined)
    })
  })

  await t.test('dois clientes e duas cenas podem pedir o mesmo modelo e cancelar separadamente', async () => {
    const path = '/modelos/compartilhado.glb'
    const outra = await context.newPage()
    await outra.goto(base + '/index.html')
    const corpo = Buffer.alloc(65536, 77)
    const internos = []
    let primeiro
    const iniciou = new Promise(resolve => primeiro = resolve)
    routes.set(path, (req, res) => {
      internos.push(req.headers['x-casal-modelo'])
      primeiro()
      const timer = setTimeout(() => res.end(corpo), 900)
      res.on('close', () => clearTimeout(timer))
    })
    async function instalar(page) {
      await page.evaluate(async path => {
        const {fetchModel} = await import('/qa/modelFetch.js')
        const original = window.fetch
        const pedidos = new Map()
        window.fetch = function(url, options) {
          if (new URL(url, location.href).pathname === path) {
            window.ultimoToken = new Headers(options.headers).get('X-Casal-Modelo')
          }
          return original.call(this, url, options)
        }
        window.comecar = nome => {
          const ctrl = new AbortController()
          const resultado = fetchModel(path, {signal:ctrl.signal}).then(r => r.arrayBuffer())
            .then(b => b.byteLength, e => e.name)
          pedidos.set(nome, {ctrl, resultado})
          return window.ultimoToken
        }
        window.parar = nome => pedidos.get(nome).ctrl.abort()
        window.resultado = nome => pedidos.get(nome).resultado
        window.restaurarFetch = () => { window.fetch = original }
      }, path)
    }
    try {
      await Promise.all([instalar(control), instalar(outra)])
      const parceiro = await outra.evaluate(() => comecar('parceiro'))
      await iniciou
      const preservado = await control.evaluate(() => comecar('preservado'))
      const abandonado = await control.evaluate(() => comecar('abandonado'))
      assert.equal(new Set([parceiro, preservado, abandonado]).size, 3)
      await control.evaluate(({path, parceiro, preservado}) => {
        const worker = navigator.serviceWorker.controller
        const url = new URL(path, location.href).href
        worker.postMessage({tipo:'cancelar-modelo', token:parceiro, url})
        worker.postMessage({tipo:'cancelar-modelo', token:preservado, url:url+'.outro'})
        parar('abandonado')
      }, {path, parceiro, preservado})
      assert.equal(await control.evaluate(() => resultado('abandonado')), 'AbortError')
      assert.deepEqual(await Promise.all([control.evaluate(() => resultado('preservado')),
        outra.evaluate(() => resultado('parceiro'))]), [corpo.length, corpo.length])
      assert.ok(internos.length && internos.every(token => token === undefined))
      await control.waitForFunction(async ({path, name}) => !!await caches.match(path, {cacheName:name}), {path, name:cacheName})
      const total = counts.get(path)
      await control.evaluate(() => comecar('remontado'))
      assert.equal(await control.evaluate(() => resultado('remontado')), corpo.length)
      assert.equal(counts.get(path), total)
    } finally {
      await control.evaluate(() => window.restaurarFetch?.())
      await outra.close()
    }
  })

  await t.test('áudio inteiro usa cache, Range e rotas privadas passam direto à rede', async () => {
    const som = '/sons/ensaio.mp3'
    const bytes = '0123456789'
    routes.set(som, (req, res) => {
      res.setHeader('Content-Type', 'audio/mpeg')
      if (req.headers.range === 'bytes=2-4') res.writeHead(206, { 'Content-Range': 'bytes 2-4/10' }).end('234')
      else res.end(bytes)
    })
    assert.equal((await fetchResult(som)).body, bytes)
    await control.waitForFunction(async ({som, cacheName}) => !!await caches.match(som, {cacheName}), {som, cacheName})
    assert.equal((await fetchResult(som)).body, bytes)
    assert.equal(counts.get(som), 1)
    async function direto(path, options) {
      const [wire, data] = await Promise.all([
        control.waitForResponse(res => res.url() === base + path),
        control.evaluate(async ({path, options}) => {
          const r = await fetch(path, options)
          return [r.status, await r.text()]
        }, {path, options}),
      ])
      assert.equal(wire.fromServiceWorker(), false, path)
      return data
    }
    assert.deepEqual(await direto(som, { headers: { Range: 'bytes=2-4' } }), [206, '234'])
    assert.equal(await cached(som), bytes)
    for (const path of ['/api/privado', '/media/privado', '/ws/teste']) {
      assert.deepEqual(await direto(path), [200, 'ok'])
      assert.equal(await cached(path), undefined)
    }
    assert.deepEqual(await direto('/enviar', { method: 'POST' }), [200, 'ok'])
    assert.equal(await cached('/enviar'), undefined)
  })

  await t.test('uma atualização incompleta conserva o worker ativo; a próxima ativa sua própria casca', async () => {
    observarAtualizacao = true
    const next = 'casal-v' + (Number(cacheName.slice('casal-v'.length)) + 1)
    const script = '/assets/boot-c9dEA130.js'
    const html = '<p>Casal atualizado</p><script src="' + script + '"></script>'
    // Apenas a resposta do servidor descartável simula o próximo pacote.
    const proximoWorker = originalWorker.replace("const CACHE = '" + cacheName + "'", "const CACHE = '" + next + "'")
    routes.set('/index.html', (_req, res) => res.end(html))
    routes.set(script, (_req, res) => res.writeHead(503).end())
    async function atualizar(novoWorker) {
      // A navegação também pode consultar /sw.js. Observe o candidato antes
      // de publicar os bytes: reg.update() pode encontrar a instalação em curso.
      const tentativa = await control.evaluateHandle(async () => {
        const reg = await navigator.serviceWorker.getRegistration()
        const observacao = { reg, candidato: null }
        reg.addEventListener('updatefound', () => { observacao.candidato = reg.installing }, { once: true })
        return observacao
      })
      worker = novoWorker
      try {
        await tentativa.evaluate(({reg}) => reg.update().then(() => {}))
        const estado = await control.waitForFunction(({candidato}) => {
          if (['activated', 'redundant'].includes(candidato?.state)) return candidato.state
        }, tentativa, { timeout: 20000 })
        return await estado.jsonValue()
      } catch (erro) {
        const estado = await tentativa.evaluate(({candidato}) => candidato?.state ?? 'sem candidato')
        throw new Error('Atualização: ' + estado + ', respostas HTTP: ' + JSON.stringify(atualizacao), { cause: erro })
      } finally {
        await tentativa.dispose()
      }
    }
    assert.equal(await atualizar(proximoWorker), 'redundant')
    worker = originalWorker
    assert.equal((await navigate('/sem-rede.html')).body, 'Casal íntegro')
    let recebeu
    const cabecalhos = new Promise(resolve => recebeu = resolve)
    routes.set('/durante-atualizacao.html', (req, res) => {
      hold(6500)(req, res)
      recebeu()
    })
    const emAndamento = navigate('/durante-atualizacao.html')
    await cabecalhos
    routes.set(boot, (_req, res) => res.writeHead(503).end('indisponível'))
    routes.set(script, (_req, res) => res.end('window.versaoDoTeste = 2'))
    const estado = await atualizar(proximoWorker + '\n// repetição da atualização no servidor de teste')
    assert.equal(estado, 'activated', JSON.stringify(atualizacao))
    const pendente = await emAndamento
    console.log('Navegação iniciada antes da ativação:', pendente)
    // O pedido já atendido pelo worker anterior pode terminar naquela versão.
    // Em ambos os casos o JS precisa executar e corresponder ao HTML.
    assert.ok(['Casal íntegro', 'Casal atualizado'].includes(pendente.body))
    assert.equal(pendente.versao, pendente.body === 'Casal atualizado' ? 2 : 1)
    routes.set(script, (_req, res) => res.writeHead(503).end('indisponível'))
    const novaPagina = await navigate('/sem-rede.html')
    assert.equal(novaPagina.body, 'Casal atualizado')
    assert.equal(novaPagina.versao, 2)
    assert.equal(await cached(script, next), 'window.versaoDoTeste = 2')
    const preservadas = await control.evaluate(async name =>
      (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname), cacheName)
    assert.deepEqual(preservadas, [boot])
    assert.equal(await cached('/index.html', 'outro-aplicativo'), 'CACHE ALHEIO')

    await context.setOffline(true)
    try {
      assert.ok((await fetchResult('/api/privado')).error)
      const offline = await navigate('/abertura-offline.html')
      assert.equal(offline.body, 'Casal atualizado')
      assert.equal(offline.versao, 2)
      assert.deepEqual(offline.assets, [[script, 200, true]])
    } finally {
      await context.setOffline(false)
    }
  })
})
