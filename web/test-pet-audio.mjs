// node --test test-pet-audio.mjs (Playwright no NODE_PATH ou instalado localmente).
// PET_AUDIO_BROWSER=firefox ou webkit usa a instalação do Playwright.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { browserFixture } from './tests/browser-fixture.mjs'
import { GRAVACOES, PASSOS, carregarAudioPet, carregarVoz } from './src/petAudio.js'

const require = createRequire(import.meta.url)
const { chromium, firefox, webkit, devices } = require('playwright')
const motor = process.env.PET_AUDIO_BROWSER || 'chrome'
const paths = new Set([...Object.values(GRAVACOES).flat(), ...PASSOS])
const mp3s = new Set([...paths].map(path => path.replace(/\.ogg$/, '.mp3')))
const oggDanificados = [GRAVACOES.gato[0], PASSOS[2]]
const pet = { id: 1, active: true, chosen: true, species: 'gato', name: 'Pet de teste', room_code: 'sala', mood: 'feliz' }
const rooms = ['sala', 'cozinha'].map((code, i) => ({
  code, name: code, x: 6 + i * 4, y: 10, w: 4, h: 4, unlocked: true, floor: 'padrao', wall: 'padrao', items: [], mess: [],
}))
const casa = { rooms, pet, pets: [pet], balance: 0, catalog: [], floors: [], walls: [],
  doors: [{ a: 'sala', b: 'cozinha', axis: 'v', x: 10, y: 11 }] }
const files = await browserFixture({
  entryPoints: [fileURLToPath(new URL('./test-pet-audio.fixture.jsx', import.meta.url))],
})

test('o miado aprovado conserva seus bytes e as cópias cabem no orçamento original', async () => {
  const original = path => readFile(new URL('./public' + path, import.meta.url))
  const gato = await original(GRAVACOES.gato[0])
  assert.equal(createHash('sha256').update(gato).digest('hex'),
    '34d45db58a5ad7b9586514bd30350f0e6c43ad9391b253cfee82a08da21eab67')
  const bytes = async caminhos => (await Promise.all([...caminhos].map(original)))
    .reduce((total, arquivo) => total + arquivo.length, 0)
  assert.ok(await bytes(mp3s) <= await bytes(paths))
})

test('falha parcial de rede: conserva os recortes bons e recupera só o que faltou', async t => {
  let agora = 1000
  t.mock.method(performance, 'now', () => agora)
  const contagens = new Map()
  const caminhos = GRAVACOES.cachorro
  t.mock.method(globalThis, 'fetch', async path => {
    const n = (contagens.get(path) || 0) + 1
    contagens.set(path, n)
    return { ok: path !== caminhos[0] || n > 1, arrayBuffer: async () => new ArrayBuffer(4) }
  })
  const ctx = { decodeAudioData: (bytes, pronto) => pronto({ duration: 0.5 }) }
  const primeiros = await Promise.all([carregarVoz(ctx, 'cachorro'), carregarVoz(ctx, 'cachorro')])
  assert.deepEqual(primeiros.map(lista => lista.length), [2, 2])
  assert.equal((await carregarVoz(ctx, 'cachorro')).length, 2)
  assert.deepEqual(caminhos.map(path => contagens.get(path)), [1, 1, 1])
  agora += 30001
  assert.equal((await carregarVoz(ctx, 'cachorro')).length, 3)
  assert.deepEqual(caminhos.map(path => contagens.get(path)), [2, 1, 1])
})

test('rede, corpo incompleto e contexto interrompido não acionam outro formato', async t => {
  const caminhos = [...PASSOS, GRAVACOES.coelho[1]]
  for (const [i, causa] of ['offline', 'http', 'corpo', 'contexto', 'interrupção'].entries()) {
    const caminho = caminhos[i]
    const pedidos = []
    const rede = t.mock.method(globalThis, 'fetch', async url => {
      pedidos.push(url)
      if (causa === 'offline') throw new TypeError('offline')
      return { ok: causa !== 'http', status: 404, arrayBuffer: async () => {
        if (causa === 'corpo') throw new TypeError('conexão interrompida')
        return new ArrayBuffer(4)
      } }
    })
    const ctx = { state: causa === 'interrupção' ? 'interrupted' : 'running',
      decodeAudioData(bytes, pronto, falha) {
        if (causa === 'interrupção') falha(null)
        else throw new DOMException('contexto fechado', 'InvalidStateError')
      } }
    assert.equal(await carregarAudioPet(ctx, caminho), null)
    assert.equal(await carregarAudioPet(ctx, caminho), null)
    assert.deepEqual(pedidos, [caminho])
    rede.mock.restore()
  }
})

test('após erro de formato e de rede no MP3, a próxima tentativa busca só o MP3', async t => {
  const caminho = GRAVACOES.coelho[0]
  const mp3 = caminho.replace('.ogg', '.mp3')
  const pedidos = []
  t.mock.method(globalThis, 'fetch', async url => {
    pedidos.push(url)
    return { ok: pedidos.length !== 2, arrayBuffer: async () => new ArrayBuffer(1) }
  })
  const buffer = { duration: 0.5 }
  const ctx = { decodeAudioData(bytes, pronto, falha) {
    if (pedidos.length === 1) falha(null) // callback legado do WebKit
    else pronto(buffer)
  } }
  assert.equal(await carregarAudioPet(ctx, caminho), null)
  assert.equal(await carregarAudioPet(ctx, caminho), null)
  assert.equal(await carregarAudioPet(ctx, caminho, { tentarAgora: true }), buffer)
  assert.equal(await carregarAudioPet(ctx, caminho), buffer)
  assert.deepEqual(pedidos, [caminho, mp3, mp3])
})

test('Sons de pets no ' + motor, async t => {
  const motores = { chrome: chromium, firefox, webkit }
  const browser = await motores[motor].launch(motor === 'chrome' ? { channel: 'chrome' } : {})
  t.after(() => browser.close())
  const erros = []

  async function pagina({ falha = false, movel = false, semAudio = false, vorbis, pedidos = [] } = {}) {
    const perfil = motor === 'webkit' ? devices['iPhone 13'] : devices['Pixel 7']
    const context = await browser.newContext(movel ? { ...perfil, isMobile: motor !== 'firefox' } : {})
    const page = await context.newPage()
    if (['sem-suporte', 'invalido', 'parcial'].includes(vorbis)) await page.addInitScript(modo => {
      const original = HTMLMediaElement.prototype.canPlayType
      HTMLMediaElement.prototype.canPlayType = function(tipo) {
        if (tipo.includes('audio/ogg')) return modo === 'sem-suporte' ? '' : 'probably'
        return original.call(this, tipo)
      }
    }, vorbis)
    if (semAudio) await page.addInitScript(() => {
      Object.defineProperty(window,'AudioContext',{value:undefined,configurable:true})
      Object.defineProperty(window,'webkitAudioContext',{value:undefined,configurable:true})
    })
    page.setDefaultTimeout(6000)
    page.on('pageerror', e => { erros.push(e.message); console.error(e.message) })
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/fixture.css"><style>#root,.lot-holder{width:360px;height:270px;overflow:auto}</style><div id="root"></div><script type="module" src="/fixture.js"></script>' })
      if (files.has(path)) return route.fulfill(files.get(path))
      if (path === '/pet-audio-meter.js') return route.fulfill({
        contentType: 'text/javascript', body: await readFile(new URL('./tests/pet-audio-meter.js', import.meta.url)),
      })
      if (/^\/lotMaterialsAssets\/[\w-]+\.webp$/.test(path)) return route.fulfill({
        contentType:'image/webp', body:await readFile(new URL('./src/world'+path,import.meta.url)),
      })
      if (paths.has(path) || mp3s.has(path)) {
        pedidos.push(path)
        if (falha === 'offline') return route.abort('internetdisconnected')
        if (falha) return route.fulfill({ status: 503 })
        const ogg = paths.has(path)
        const corromper = vorbis === 'invalido' || (vorbis === 'parcial' && oggDanificados.includes(path))
        const body = ogg && corromper ? Buffer.from('Ogg inválido para o teste')
          : await readFile(new URL('./public' + path, import.meta.url))
        return route.fulfill({ contentType: ogg ? 'audio/ogg' : 'audio/mpeg', body })
      }
      if (path === '/api/house') return route.fulfill({ json: casa })
      if (path === '/api/pet/routines') return route.fulfill({json:{
        server_now:new Date().toISOString(), room:rooms[0], pets:[pet], pet_id:pet.id,
        options:[], active:[], current:null, latest:null, progress:{achieved:false,distinct:0,goal:3,bond:0},
      }})
      if (path === '/api/pet/items') return route.fulfill({json:{items:[]}})
      if (path === '/api/pet/cuddle') return route.fulfill({ json: { pet } })
      return route.fulfill({ status: 404 })
    })
    await page.goto('http://127.0.0.1/', { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.locator('.pet-canvas').waitFor()
    return page
  }

  async function acariciarNaCasa(page) {
    await page.locator('[data-lot-target="pet-'+pet.id+'"]').tap({timeout:15000})
    const cuidados=page.getByRole('group',{name:'Cuidados de '+pet.name})
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/pet/cuddle'),
      cuidados.getByRole('button',{name:'Fazer carinho'}).tap(),
    ])
    assert.equal(response.status(),200)
    assert.equal(new URL(response.url()).searchParams.get('pet_id'),String(pet.id))
    await page.getByText(pet.name+' recebeu carinho.',{exact:true}).waitFor()
  }

  const probe = await pagina()
  const temAudio = await probe.evaluate(() => !!(window.AudioContext || window.webkitAudioContext))
  await probe.context().close()
  await t.test('sem Web Audio: canvas e botão de carinho continuam funcionando', async () => {
    const page = await pagina({ movel: true, semAudio:true })
    const carinhos = []
    page.on('request', req => {
      const url = new URL(req.url())
      if (req.method() === 'POST' && url.pathname === '/api/pet/cuddle') carinhos.push(url.searchParams.get('pet_id'))
    })
    await page.locator('.pet-canvas').tap()
    await page.evaluate(() => qa.casa())
    await acariciarNaCasa(page)
    assert.deepEqual(carinhos, [String(pet.id)])
    assert.equal(await page.evaluate(() => qa.estado()), undefined)
    await page.context().close()
  })
  if (!temAudio) {
    assert.deepEqual(erros, [])
    return
  }
  await t.test('primeiro gesto no canvas, carinho, marcha do lote e mudo imediato', async () => {
    const page = await pagina({ movel: true })
    const canvas = page.locator('.pet-canvas')
    assert.equal(await page.evaluate(() => qa.estado()), undefined)
    await canvas.tap()
    await page.waitForFunction(() => qa.fontes().length && qa.estado() === 'running')
    await page.evaluate(() => qa.preparar())
    await page.evaluate(() => qa.prepararMedidor())
    await page.evaluate(() => { qa.definirMudo(true); qa.definirMudo(false); qa.limpar() })
    await canvas.tap()
    await canvas.tap()
    assert.deepEqual(await page.evaluate(() => qa.fontes()), ['/sons/gato-miado.ogg'])
    const gravado = await page.evaluate(() => qa.medirSaida(qa.ultimoInicio(), 0.18))
    assert.ok(gravado.peak > 0.002 && gravado.rms > 0.001, JSON.stringify(gravado))
    await page.evaluate(() => { qa.definirMudo(true); window.casalSound('pet-step', 'coelho') })
    const mudo = await page.evaluate(() => qa.medirSaida(qa.agora() + 0.04, 0.2))
    assert.equal(mudo.peak, 0)
    assert.equal(await page.evaluate(() => qa.fontes().length), 1)
    await page.evaluate(() => { qa.definirMudo(false); qa.limpar(); qa.casa() })
    await acariciarNaCasa(page)
    await page.waitForFunction(() => qa.fontes().includes('/sons/gato-miado.ogg'))
    await page.locator('.world-drawing canvas, .lot-canvas').first().scrollIntoViewIfNeeded()
    await page.waitForFunction(() => qa.fontes().some(path => path.includes('/passo-')), null, { timeout: 15000 })
    await page.context().close()
  })

  await t.test('rodízio, passada e margem da mixagem a 44,1 e 48 kHz', async () => {
    const page = await pagina()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => qa.estado() === 'running')
    await page.evaluate(() => qa.preparar())
    const picos = []
    for (const taxa of [44100, 48000]) {
      for (const [especie, arquivos] of Object.entries(GRAVACOES)) {
        const vozes = []
        for (let i = 0; i < arquivos.length * 2; i++) {
          const { pico, eventos } = await page.evaluate(([e, t]) => qa.medir(e, 'voz', 1, t), [especie, taxa])
          assert.equal(eventos.length, 1)
          assert.ok(pico > 0.05 && pico < 0.8, especie + ' pico=' + pico)
          picos.push(pico)
          vozes.push(eventos[0].arquivo)
        }
        assert.deepEqual(vozes.slice(0, arquivos.length).sort(), [...arquivos].sort())
        assert.deepEqual(vozes.slice(arquivos.length).sort(), [...arquivos].sort())
        if (arquivos.length > 1) assert.notEqual(vozes[arquivos.length], vozes[arquivos.length - 1])
        const passo = await page.evaluate(([e, t]) => qa.medir(e, 'passo', 1, t), [especie, taxa])
        assert.ok(passo.pico > 0.012 && passo.pico < 0.13, especie + ' passo=' + passo.pico)
        assert.equal(passo.eventos.length, ['cachorro','coelho','passaro'].includes(especie) ? 2 : 1)
        if (passo.eventos.length === 2) {
          assert.notEqual(passo.eventos[0].arquivo, passo.eventos[1].arquivo)
          assert.ok(passo.eventos[1].quando > passo.eventos[0].quando)
        }
      }
    }
    console.log('Picos das vozes gravadas (dBFS):', ...[Math.min(...picos), Math.max(...picos)].map(x => (20 * Math.log10(x)).toFixed(1)))
    // Mesmo miado, mesma velocidade: metade do ganho deve produzir metade da amplitude.
    const niveis = await page.evaluate(async () => {
      const random = Math.random
      Math.random = () => 0.5
      try {
        return [await qa.medir('gato', 'voz', 1, 48000), await qa.medir('gato', 'voz', 0.5, 48000)].map(r => r.pico)
      } finally { Math.random = random }
    })
    assert.ok(Math.abs(niveis[1] / niveis[0] - 0.5) < 0.001)
    await page.evaluate(() => {
      qa.limpar()
      window.casalSound('pet', 'gato', { volume: 0 })
      window.casalSound('step', '', { volume: 0 })
    })
    assert.deepEqual(await page.evaluate(() => qa.fontes()), [])
    const impactos = await page.evaluate(() => {
      for (const especie of ['gato', 'gato', 'capivara', 'dragao']) window.casalSound('pet-step', especie)
      return qa.fontes()
    })
    assert.equal(impactos.length, 2)
    assert.ok(impactos.every(path => PASSOS.includes(path)))
    await page.context().close()
  })

  await t.test('reserva sem rede, bloqueio de armazenamento e retomada', async () => {
    const pedidos = []
    const page = await pagina({ falha: true, pedidos })
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw Error('indisponível') } })
    // Gesto neutro para instalar o medidor antes da primeira vocalização.
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => qa.estado() === 'running')
    await page.evaluate(() => qa.prepararMedidor())
    await page.evaluate(() => qa.atrasarPrimeiroRuido(750))
    await page.locator('.pet-canvas').click()
    async function medirReserva() {
      await page.waitForFunction(() => qa.fontes().length > 0)
      assert.deepEqual(await page.evaluate(() => qa.fontes()), ['reserva'])
      assert.equal(await page.evaluate(() => qa.ultimoEmLoop()), true)
      const pcm = await page.evaluate(() => qa.medirSaida(qa.ultimoInicio()))
      assert.ok(pcm.peak > 0.001 && pcm.rms > 0.001 && pcm.audibleMs > 80, JSON.stringify(pcm))
      return pcm
    }
    // O leitor chega depois da sílaba e de toda a antiga janela do analisador.
    await page.waitForFunction(() => qa.ultimoEmLoop() && qa.agora() - qa.ultimoInicio() > 1.5)
    const primeira = await medirReserva()
    // A janela tardia acima já inclui o fim da sílaba. Silencie uma voz nova
    // depois de medir seu ataque, para verificar o corte de um canal ativo.
    await page.evaluate(() => { qa.limpar(); window.casalSound('pet', 'gato') })
    await page.waitForFunction(() => qa.ultimoEmLoop())
    const ataque = await page.evaluate(() => qa.medirSaida(qa.ultimoInicio(), 0.1))
    assert.ok(ataque.rms > 0.001, JSON.stringify(ataque))
    await page.evaluate(() => { qa.definirMudo(true); qa.limpar(); window.casalSound('pet', 'gato') })
    const mudo = await page.evaluate(() => qa.medirSaida(qa.agora() + 0.04, 0.2))
    assert.equal(mudo.peak, 0)
    assert.deepEqual(await page.evaluate(() => qa.fontes()), [])
    await page.evaluate(() => { qa.definirMudo(false); window.casalSound('pet', 'gato') })
    const retomada = await medirReserva()
    assert.equal(pedidos.length, paths.size)
    assert.equal(new Set(pedidos).size, paths.size)
    console.log('Reserva na saída (pico/RMS/ms acima de 0,001)', primeira, retomada)
    await page.context().close()
  })
  await t.test('rede desconectada conserva a passada de reserva e faz uma tentativa por tomada', async () => {
    for (const vorbis of ['normal', 'sem-suporte']) {
      const pedidos = []
      const page = await pagina({ falha: 'offline', vorbis, pedidos })
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => qa.estado() === 'running')
      await page.evaluate(() => qa.prepararMedidor())
      const pcm = await page.evaluate(() => {
        const inicio = qa.agora()
        window.casalSound('pet-step', 'gato')
        return qa.medirSaida(inicio, 0.15)
      })
      assert.ok(pcm.peak > 0.005 && pcm.rms > 0.001 && pcm.audibleMs > 15, JSON.stringify(pcm))
      const ogg = await page.evaluate(() => !!new Audio().canPlayType('audio/ogg; codecs="vorbis"'))
      assert.deepEqual([...pedidos].sort(), [...(ogg ? paths : mp3s)].sort())
      await page.context().close()
    }
  })

  await t.test('Ogg válido, falha real de decodificação e MP3 direto preservam as 16 tomadas', async () => {
    let base
    const saida = {}
    for (const vorbis of ['normal', 'parcial', 'invalido', 'sem-suporte']) {
      const pedidos = []
      const page = await pagina({ vorbis, pedidos })
      assert.deepEqual(pedidos, [])
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => qa.estado() === 'running')
      // A preparação do gesto e os dois leitores concorrentes dividem a mesma carga.
      await page.evaluate(() => Promise.all([qa.preparar(), qa.preparar()]))
      const tomadas = await page.evaluate(() => qa.medidasDasTomadas())
      if (!base) base = tomadas
      let menorCorrelacao = 1, maiorDb = 0, maiorDifMs = 0
      for (const [path, tomada] of Object.entries(tomadas)) {
        const ref = base[path]
        const delta = Math.abs(20 * Math.log10(tomada.rms / ref.rms))
        const difMs = 1000 * Math.abs(tomada.duracao - ref.duracao)
        assert.equal(tomada.canais, ref.canais)
        // Chrome descarta até 128 amostras finais em Vorbis a 32 kHz (4 ms).
        assert.ok(difMs < 4.1, path + ' diferença de duração em ms ' + difMs)
        assert.ok(delta < 0.16, path + ' diferença de RMS em dB ' + delta)
        const n = Math.min(tomada.onda.length, ref.onda.length)
        let produto = 0, energia = 0, energiaRef = 0
        for (let i = 0; i < n; i++) {
          const a = tomada.onda[i], b = ref.onda[i]
          produto += a*b
          energia += a*a
          energiaRef += b*b
        }
        const correlacao = produto / Math.sqrt(energia * energiaRef)
        assert.ok(correlacao > 0.97, path + ' correlação da tomada ' + correlacao)
        menorCorrelacao = Math.min(menorCorrelacao, correlacao)
        maiorDb = Math.max(maiorDb, delta)
        maiorDifMs = Math.max(maiorDifMs, difMs)
      }
      await page.evaluate(() => qa.prepararMedidor())
      const rmsSaida = {}
      for (const kind of ['pet', 'pet-step']) {
        const medicao = await page.evaluate(async kind => {
          qa.limpar()
          const random = Math.random
          Math.random = () => 0.5
          try { window.casalSound(kind, 'gato') } finally { Math.random = random }
          return { fontes: qa.fontes(), pcm: await qa.medirSaida(qa.ultimoInicio(), 1) }
        }, kind)
        assert.equal(medicao.fontes.length, 1)
        assert.ok(kind==='pet' ? medicao.fontes[0]===GRAVACOES.gato[0] : PASSOS.includes(medicao.fontes[0]))
        assert.ok(medicao.pcm.peak>0.01 && medicao.pcm.rms>0.001, JSON.stringify(medicao))
        rmsSaida[kind] = medicao.pcm.rms
        saida[kind] ??= medicao
        assert.deepEqual(medicao.fontes, saida[kind].fontes)
        const delta = Math.abs(20*Math.log10(medicao.pcm.rms/saida[kind].pcm.rms))
        assert.ok(delta<0.5, kind+' diferença de RMS na saída: '+delta+' dB')
        assert.ok(Math.abs(medicao.pcm.audibleMs-saida[kind].pcm.audibleMs)<15, JSON.stringify(medicao))
      }
      const suportaVorbis = await page.evaluate(() => !!new Audio().canPlayType('audio/ogg; codecs="vorbis"'))
      const esperados = suportaVorbis ? [...paths] : [...mp3s]
      if (vorbis === 'invalido') esperados.push(...mp3s)
      if (vorbis === 'parcial') esperados.push(...oggDanificados.map(path => path.replace('.ogg', '.mp3')))
      assert.deepEqual([...pedidos].sort(), esperados.sort())
      console.log(motor, vorbis, { pedidos: pedidos.length, menorCorrelacao, maiorDb, maiorDifMs, rmsSaida })
      await page.context().close()
    }
  })
  assert.deepEqual(erros, [])
})
