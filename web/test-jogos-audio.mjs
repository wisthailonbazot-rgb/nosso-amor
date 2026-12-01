import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './tests/disposable-api.mjs'
import { gestoDoParceiro } from './src/somCozinha.js'
import { eventoNaval } from './src/somNaval.js'
import { criarTimbre, TIMBRES } from './src/timbresJogo.js'
import { EFEITOS } from './src/jogoAudio.js'

test('todos os timbres locais produzem PCM distinto, limitado e curto', () => {
  const assinaturas = new Set()
  const ctx = { sampleRate: 48000, createBuffer(_, length) {
    const samples = new Float32Array(length)
    return { getChannelData: () => samples }
  } }
  assert.deepEqual(Object.keys(EFEITOS).sort(), Object.keys(TIMBRES).sort())
  for (const [nome, notas] of Object.entries(TIMBRES)) {
    const pcm = criarTimbre(ctx, notas).getChannelData(0)
    const pico = pcm.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
    assert.ok(pico > 0.05 && pico < 1 && pcm.length < ctx.sampleRate / 2, nome)
    assert.equal(pcm[0], 0)
    assert.ok(Math.abs(pcm.at(-1)) < 1e-5)
    assinaturas.add(Buffer.from(pcm.buffer).toString('base64'))
  }
  assert.equal(assinaturas.size, Object.keys(TIMBRES).length)
})

test('naval distingue os dois tabuleiros, o último tiro e o cancelamento sem vencedor', () => {
  const antes = { id: 1, status: 'in_progress', lado_pronto: true, meus_tiros: [],
    meu_tabuleiro: { navios: [], tiros_recebidos: [] } }
  for (const [acertou, afundou, som] of [[false, false, 'agua'], [true, false, 'acerto'], [true, true, 'afunda']]) {
    const tiro = { linha: 1, coluna: 0, acertou, afundou }
    const propria = { ...antes, meus_tiros: [tiro] }
    assert.equal(eventoNaval(antes, propria), som)
    assert.equal(eventoNaval(propria, structuredClone(propria)), undefined)
    const navios = acertou ? [{ tamanho: 2, casas: [[1, 0], [1, 1]], atingidas: afundou ? [[1, 0], [1, 1]] : [[1, 0]] }] : []
    const recebida = { ...antes, meu_tabuleiro: { navios, tiros_recebidos: [tiro] } }
    assert.equal(eventoNaval(antes, recebida), som)
  }
  assert.equal(eventoNaval({ ...antes, lado_pronto: false }, antes), 'frota')
  for (const [vencedor, som] of [[true, 'vitoria'], [false, 'derrota'], [null, undefined]]) {
    const fim = { ...antes, status: 'finished', sou_o_vencedor: vencedor }
    assert.equal(eventoNaval(antes, fim), som)
    assert.equal(eventoNaval(fim, fim), undefined)
    assert.equal(eventoNaval(null, fim), undefined)
    assert.equal(eventoNaval({ ...antes, id: 2 }, fim), undefined)
  }
})

test('cozinha a dois anuncia apenas gestos novos e confirmados do parceiro', () => {
  const mao = { ing: 'tomate' }, prato = { ing: 'prato', montado: [] }
  const antes = { id: 3, meu_lado: 'p1', agora_ms: 10, entregues: 0, errados: 0,
    cozinheiros: { p2: { saiu_ms: 5, chega_ms: 10, mao: null } }, estacoes: [{ id: 1 }] }
  const depois = { ...antes, agora_ms: 30, estacoes: [{ id: 1, tipo: 'd' }],
    cozinheiros: { p2: { saiu_ms: 25, chega_ms: 200, estacao_alvo: 1, mao } } }
  assert.equal(gestoDoParceiro(antes, depois), 'pegar')
  assert.equal(gestoDoParceiro(depois, structuredClone(depois)), undefined)
  for (const mudanca of [{ solo: true }, { acabou: true }, { id: 9 }, { agora_ms: 900 }]) {
    assert.equal(gestoDoParceiro(antes, { ...depois, ...mudanca }), undefined)
  }
  for (const [tipo, fase, antesMao, maoNova, itemAntigo, itemNovo, alteracao, esperado] of [
    ['pratos', null, null, prato, null, null, {}, 'prato'],
    ['pia', 'lavando', null, null, null, null, {}, 'lavar'],
    ['lixo', null, mao, null, null, null, {}, 'lixo'],
    ['tabua', 'picando', mao, null, null, mao, {}, 'picar'],
    ['panela', 'cozinhando', mao, null, null, mao, {}, 'panela'],
    ['bancada', null, mao, null, null, mao, {}, 'largar'],
    ['bancada', null, mao, null, prato, { ...prato, montado: [mao] }, {}, 'montar'],
    ['entrega', null, prato, null, null, null, { entregues: 1 }, 'entregue'],
    ['entrega', null, prato, null, null, null, { errados: 1 }, 'errado'],
    ['entrega', null, prato, null, null, null, {}, undefined],
  ]) {
    const a = { ...antes, cozinheiros: { p2: { ...antes.cozinheiros.p2, mao: antesMao } }, estacoes: [{ id: 1, item: itemAntigo }] }
    const b = { ...depois, ...alteracao, estacoes: [{ id: 1, tipo, fase, item: itemNovo }],
      cozinheiros: { p2: { ...depois.cozinheiros.p2, mao: maoNova } } }
    assert.equal(gestoDoParceiro(a, b), esperado)
  }
})

test('rotas reais e Web Audio no Chrome', { timeout: 160000 }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'casal-sons-jogos-'))
  let api, vite, browser
  try {
    api = await startApi(dir)
    vite = await createServer({ root: fileURLToPath(new URL('./', import.meta.url)),
      optimizeDeps: { entries: ['index.html'] }, logLevel: 'error', cacheDir: path.join(dir, 'cache'),
      server: { host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api': api.api, '/ws': { target: api.api, ws: true } } } })
    await vite.listen()
    const origin = 'http://127.0.0.1:' + vite.httpServer.address().port
    browser = await chromium.launch({ channel: 'chrome' })
    const context = await browser.newContext({ baseURL: origin, serviceWorkers: 'block' })
    const login = await context.request.post('/api/auth/login', { data: { slug: 'ele', password: 'teste-ele' } })
    assert.equal(login.status(), 200)
    await context.addInitScript(token => {
      localStorage.setItem('casal.token', token)
      localStorage.setItem('casal:cozinha-vista', '2d')
      window.sons = []
      window.fontes = []
      window.bipes = 0
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (quando = 0, ...resto) {
        fontes.push({ fonte: this, atraso: quando - this.context.currentTime })
        return start.call(this, quando, ...resto)
      }
      const osc = OscillatorNode.prototype.start
      OscillatorNode.prototype.start = function (...args) { window.bipes++; return osc.apply(this, args) }
    }, (await login.json()).token)
    const page = await context.newPage()
    const erros = []
    page.on('pageerror', e => erros.push(e.message))
    const botao = name => page.getByRole('button', { name, exact: true })
    async function abrir(code) {
      await page.goto('/jogos/' + code)
      await page.locator('[data-game-audio]').waitFor()
      assert.equal(await page.locator('.jogos-tabs').count(), 0)
      assert.equal(await page.getByRole('link', { name: 'Voltar ao fliperama' }).getAttribute('href'), '/jogos')
      if (code !== 'corrida') assert.equal(await page.locator('.runner-frame').count(), 0)
      await page.evaluate(() => {
        const play = window.casalSound
        window.casalSound = (...args) => { sons.push(args[0]); return play(...args) }
      })
    }

    await t.test('cinco deep links, guarda do pet e retorno ao salão', async () => {
      for (const code of ['corrida', 'bolinha']) {
        await abrir(code)
        assert.equal(await page.getByRole('link', { name: 'Escolher bichinho' }).getAttribute('href'), '/pet')
      }
      // Com um pet disponível a corrida só deve montar no próprio endereço.
      await page.route('**/api/pet', r => r.fulfill({ json: { pet: { chosen: true, name: 'Luna', species: 'gato', stats: { energy: 100 } } } }))
      for (const code of ['corrida', 'bolinha', 'memoria', 'naval', 'cozinha']) {
        await abrir(code)
        assert.equal(await page.locator('.runner-frame').count(), Number(code === 'corrida'))
      }
      await page.getByRole('link', { name: 'Voltar ao fliperama' }).click()
      await page.waitForURL('**/jogos')
      assert.equal(await page.locator('[data-game-audio] .runner-frame').count(), 0)
    })

    await t.test('cartas, erro, par e vitória uma vez; controles silenciosos e mudo', async () => {
      await page.route('**/api/games/memoria', r => r.fulfill({ json: { cartas: ['a','b','a','b'], pares: 2 } }))
      await page.route('**/api/games/memoria/fim', r => r.fulfill({ json: { coins: 0 } }))
      await abrir('memoria')
      const carta = i => page.locator('.memo-carta').nth(i).click()
      await carta(0)
      await carta(0)
      await carta(1)
      await carta(2) // terceira, bloqueada durante a olhada
      await page.waitForFunction(() => !document.querySelector('.memo-carta.virada'))
      await carta(0)
      await carta(2)
      await carta(1)
      await carta(3)
      await botao('Jogar de novo').waitFor()
      const eventos = ['virar','virar','erro','virar','virar','par','virar','virar','vitoria'].map(s => 'memoria-' + s)
      assert.deepEqual(await page.evaluate(() => sons), eventos)
      assert.equal(await page.evaluate(() => fontes.length), eventos.length)
      await botao('Jogar de novo').click()
      await botao('Desligar o som').click()
      await carta(0)
      assert.equal(await page.evaluate(() => fontes.length), eventos.length)
      await botao('Ligar o som').click()
      assert.equal(await page.evaluate(() => bipes), 0)
    })

    await t.test('tiro aceito e tiro vencedor tocam uma vez; reabrir o resultado fica em silêncio', async () => {
      let partida = { id: 123, revision: 1, status: 'in_progress', lado_pronto: true, outro_pronto: true,
        sua_vez: true, meus_tiros: [], lado_do_tamanho: 2, frota_modelo: [2], afundados_meus: 0,
        afundados_dele: 0, meu_tabuleiro: { navios: [], tiros_recebidos: [] } }
      await page.route('**/api/games/naval', r => r.fulfill({ json: { partida } }))
      await page.route('**/api/games/naval/123/tiro', r => {
        const venceu = partida.meus_tiros.length === 1
        const tiro = { ...r.request().postDataJSON(), acertou: true, afundou: venceu }
        partida = { ...partida, revision: partida.revision + 1, meus_tiros: [...partida.meus_tiros, tiro],
          status: venceu ? 'finished' : 'in_progress', sou_o_vencedor: venceu }
        return r.fulfill({ json: { partida, ...tiro, venceu } })
      })
      await abrir('naval')
      const casas = page.locator('.naval-mar button')
      await casas.nth(0).click()
      await page.locator('.naval-mar button.acerto').waitFor()
      await casas.nth(1).click()
      await botao('Revanche').waitFor()
      assert.deepEqual(await page.evaluate(() => sons), ['naval-acerto', 'naval-vitoria'])
      assert.equal(await page.evaluate(() => bipes), 0)
      await abrir('naval')
      await botao('Revanche').waitFor()
      assert.deepEqual(await page.evaluate(() => sons), [])
    })

    await t.test('chegada da cozinha com API real, cancelamento ao sair e fim histórico silencioso', async () => {
      await abrir('cozinha')
      await botao('Jogar sozinho').click()
      const proximo = page.locator('.cozinha-guia button:enabled')
      // A primeira despensa pode estar ao lado do chef (zero passos).
      // Siga ações aceitas até o servidor mandar uma caminhada real.
      let espera = 0
      for (let i = 0; i < 8 && espera === 0; i++) {
        const [r] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/acao')), proximo.click()])
        const vista = (await r.json()).partida
        assert.ok(vista.resultado?.som, vista.recusado)
        espera = (vista.resultado.chega_ms - vista.agora_ms) / 1000
      }
      assert.ok(espera > 0)
      await page.waitForFunction(() => fontes.some(x => x.atraso > 0))
      const atraso = await page.evaluate(() => fontes.find(x => x.atraso > 0).atraso)
      assert.ok(Math.abs(atraso - espera) < 0.1, String(atraso) + ' / ' + espera)
      await page.getByRole('link', { name: 'Voltar ao fliperama' }).click()
      await page.locator('.cozinha-hud').waitFor({ state: 'detached' })
      assert.equal(await page.evaluate(() => fontes.find(x => x.atraso > 0).fonte.onended === null), true)
      await abrir('cozinha')
      await botao('Encerrar').click()
      await botao('Fechar').waitFor()
      assert.deepEqual(await page.evaluate(() => sons.filter(s => s === 'cozinha-fim')), ['cozinha-fim'])
      await abrir('cozinha')
      await botao('Fechar').waitFor()
      assert.deepEqual(await page.evaluate(() => sons), [])
      assert.equal(await page.evaluate(() => fontes.some(x => x.fonte.loop)), false)
    })

    await t.test('ganho, interrupção de fontes agendadas e ausência de replay', async () => {
      await abrir('memoria')
      await page.getByRole('slider', { name: 'Volume dos jogos' }).press('End')
      const result = await page.evaluate(async () => {
        const audio = await import('/src/jogoAudio.js')
        const { audioCtx } = await import('/src/sound.js')
        const ctx = audioCtx()
        const ganho = audio.lerGanhoJogos()
        const ausente = audio.tocarEfeito('evento-inexistente')
        const zero = audio.tocarEfeito('memoria-virar', { volume: 0 })
        const tocar = () => audio.tocarEfeito('memoria-par', { atraso: 3 })
        const limpezas = []
        for (const evento of ['mute', 'pagehide', 'visibilitychange', 'freeze', 'suspend']) {
          if (!tocar()) throw Error('Sem fonte para ' + evento)
          const fonte = fontes.at(-1).fonte
          if (evento === 'mute') {
            audio.definirMudo(true)
            if (tocar()) throw Error('Tocou no mudo')
            audio.definirMudo(false)
          } else if (evento === 'suspend') {
            await ctx.suspend()
            await new Promise(r => setTimeout(r, 20))
            if (tocar()) throw Error('Tocou suspenso')
            await ctx.resume()
          } else if (evento === 'visibilitychange') {
            Object.defineProperty(document, 'hidden', { configurable: true, value: true })
            document.dispatchEvent(new Event(evento))
            if (tocar()) throw Error('Tocou oculto')
            delete document.hidden
          } else {
            const destino = evento === 'pagehide' ? window : document
            destino.dispatchEvent(new Event(evento))
            if (tocar()) throw Error('Tocou durante ' + evento)
            destino.dispatchEvent(new Event(evento === 'pagehide' ? 'pageshow' : 'resume'))
          }
          limpezas.push(fonte.onended === null)
        }
        return { ganho, ausente, zero, limpezas, total: fontes.length }
      })
      assert.deepEqual(result, { ganho: 1, ausente: false, zero: false, limpezas: Array(5).fill(true), total: 5 })
    })
    await t.test('as gravações locais decodificam e o ganho chega ao canal de saída', async () => {
      await abrir('memoria')
      await page.getByRole('slider', { name: 'Volume dos jogos' }).press('End')
      const result = await page.evaluate(async () => {
        const audio = await import('/src/jogoAudio.js')
        const { audioCtx } = await import('/src/sound.js')
        const ctx = audioCtx()
        const arquivos = Object.values(audio.EFEITOS).filter(Boolean)
        const duracoes = await Promise.all(arquivos.map(async caminho => {
          const resposta = await fetch(caminho)
          if (!resposta.ok) throw Error(caminho)
          return (await ctx.decodeAudioData(await resposta.arrayBuffer())).duration
        }))
        audio.definirGanhoJogos(0.25)
        // Este documento só abriu a memória. O primeiro tiro usa a reserva.
        audio.tocarEfeito('naval-acerto')
        const primeira = fontes.at(-1).fonte.buffer
        const nodes = []
        const connect = AudioNode.prototype.connect
        AudioNode.prototype.connect = function (...args) {
          if (this instanceof GainNode && args[0] instanceof GainNode) nodes.push([this, args[0]])
          return connect.apply(this, args)
        }
        try {
          for (let i = 0; i < 40 && fontes.at(-1).fonte.buffer === primeira; i++) {
            await new Promise(r => setTimeout(r, 25))
            audio.tocarEfeito('naval-acerto', { volume: 0.3 })
          }
          const gravacao = fontes.at(-1).fonte.buffer
          const duracao = duracoes[arquivos.indexOf(audio.EFEITOS['naval-acerto'])]
          // A saída do ganho de cada voz está conectada ao mestre dos jogos.
          return { todas: duracoes.every(d => d > 0), quantidade: arquivos.length,
            gravada: Math.abs(gravacao.duration - duracao) < 0.001,
            reserva: primeira !== gravacao, ganhoPorVoz: nodes.at(-1)[0].gain.value, mestre: nodes.at(-1)[1].gain.value }
        } finally { AudioNode.prototype.connect = connect }
      })
      assert.ok(Math.abs(result.mestre - 0.25) < 0.001)
      assert.equal(result.quantidade, 16)
      assert.ok(result.todas && result.gravada && result.reserva)
      assert.ok(result.ganhoPorVoz > 0 && result.ganhoPorVoz <= 1)
    })
    assert.deepEqual(erros, [])
  } finally {
    await browser?.close()
    await vite?.close()
    await api?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
