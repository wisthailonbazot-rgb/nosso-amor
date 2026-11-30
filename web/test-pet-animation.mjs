import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'vite'
import { animacaoNaCasa, criarAnimacaoPet } from './src/render/petAnimation.js'
import { clipeDe, CODIGOS_ESPECIE, NOMES_CLIPES, planoDe, poseEm } from './src/render/petRig.js'

test('todas as espécies passam pelos clipes, da caixa da casa ao palco ampliado', () => {
  for (const especie of CODIGOS_ESPECIE) {
    for (const escala of [52 / 108, 1, 3]) {
      const plano = planoDe(especie, 0.4, escala)
      const motor = criarAnimacaoPet()
      let t = 1000
      for (const acao of NOMES_CLIPES) {
        const nome = clipeDe(acao, plano)
        for (const delta of [0, 100, 220, 430]) {
          const pose = motor.amostrar(nome, plano, t + delta, {}, false)
          assert.ok(Object.values(pose).filter(v => typeof v === 'number').every(Number.isFinite))
          assert.equal(pose.pes.length, plano.tipo === 'bipede' ? 2 : 4)
          assert.ok(pose.pes.every(pe => Number.isFinite(pe.x) && Number.isFinite(pe.y)))
        }
        t += 500
      }
    }
  }
})

test('a troca parte da pose visível, inclusive se outra reação interromper o tween', () => {
  const motor = criarAnimacaoPet()
  const plano = planoDe('gato')
  const ver = (nome, t) => motor.amostrar(nome, plano, t, { id: 4 }, false)
  const dormindo = ver('dormir', 9000)
  const inicio = ver('chamar', 9050)
  assert.equal(inicio.cabecaY, dormindo.cabecaY)
  assert.deepEqual(inicio.pes, dormindo.pes)
  const meio = ver('chamar', 9160)
  const destino = poseEm('chamar', plano, 110)
  assert.ok(Math.abs(meio.cabecaY - (inicio.cabecaY + destino.cabecaY) / 2) < 1e-8)
  assert.equal(ver('escovar', 9170).cabecaY, meio.cabecaY)
  assert.deepEqual(ver('escovar', 9390), poseEm('escovar', plano, 220))
})

test('cadência independe dos FPS e repetir a ação com nova chave reinicia o gesto', () => {
  const plano = planoDe('coelho')
  function simular(quadros) {
    const motor = criarAnimacaoPet()
    const pet = { action: 'escovar', actionKey: 1 }
    motor.amostrar('parado', plano, 0, {}, false)
    for (let i = 0; i <= quadros; i++) motor.amostrar('escovar', plano, 100 + i * 400 / quadros, pet, false)
    const pose = motor.amostrar('escovar', plano, 580, pet, false)
    assert.equal(motor.amostrar('escovar', plano, 600, { ...pet, actionKey: 2 }, false).fase, 0)
    return pose
  }
  assert.deepEqual(simular(12), simular(48))
})

test('movimento reduzido preserva respostas diferentes e estáveis para as seis espécies', () => {
  for (const especie of CODIGOS_ESPECIE) {
    const plano = planoDe(especie)
    const motor = criarAnimacaoPet()
    const pose = (acao, t) => motor.amostrar(acao, plano, t, {}, true)
    const escova = pose('escovar', 10)
    assert.deepEqual(pose('escovar', 7200), escova)
    const atento = pose('chamar', 7300)
    assert.deepEqual(pose('chamar', 9999), atento)
    assert.notEqual(atento.cabecaY, escova.cabecaY)
    assert.notEqual(atento.olhos, escova.olhos)
  }
})

test('a reação feliz amortece a aterrissagem e o pássaro equilibra o salto com as asas', () => {
  const gato = planoDe('gato')
  assert.ok(poseEm('feliz', gato, 90).corpoY > 0)
  assert.ok(poseEm('feliz', gato, 470).corpoY < 0)
  assert.ok(poseEm('feliz', gato, 865).corpoY > 0)
  const passaro = planoDe('passaro')
  assert.ok(poseEm('andar', passaro, 110).asaAbrir > 0.2)
  assert.equal(poseEm('andar', planoDe('coelho'), 110).asaAbrir, 0)
})

test('a casa isola moradores e cenas, troca a ordem e libera o morador ausente', () => {
  const sala = {}, quarto = {}
  const gato = animacaoNaCasa(sala, 0, 100)
  const outro = animacaoNaCasa(sala, 4, 100)
  assert.notEqual(outro, gato)
  assert.notEqual(animacaoNaCasa(quarto, 0, 100), gato)
  assert.equal(animacaoNaCasa(sala, 4, 133), outro)
  assert.equal(animacaoNaCasa(sala, 0, 133), gato)
  animacaoNaCasa(sala, 4, 166)
  assert.notEqual(animacaoNaCasa(sala, 0, 199), gato)
})

const browser = [
  process.env.PET_TEST_BROWSER,
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(p => p && existsSync(p))

test('Canvas2D real no PetCanvas e na casa', { skip: browser ? false : 'defina PET_TEST_BROWSER para Chrome ou Edge' }, async () => {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const pacote = await build({
    root, configFile: false, envDir: false, publicDir: false, logLevel: 'error',
    esbuild: { jsx: 'automatic' },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: path.join(root, 'tests/pet-animation-browser.jsx'), name: 'PetTest', formats: ['iife'] } },
  })
  const pasta = await mkdtemp(path.join(tmpdir(), 'casal-pet-test-'))
  try {
    const html = path.join(pasta, 'teste.html')
    await writeFile(path.join(pasta, 'teste.js'), pacote[0].output[0].code)
    await writeFile(html, '<!doctype html><meta charset="utf-8"><div id="palco" style="width:375px;height:300px"></div><pre id="resultado"></pre><script src="./teste.js"></script>')
    const { stdout } = await promisify(execFile)(browser, [
      '--headless', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--no-first-run',
      '--user-data-dir=' + path.join(pasta, 'perfil'), '--dump-dom', pathToFileURL(html).href,
    ], { timeout: 45000, windowsHide: true, maxBuffer: 2 ** 20 })
    assert.match(stdout, /data-pet-test="ok"/, stdout.match(/<pre[^>]*>(.*?)<\/pre>/s)?.[1] || stdout)
  } finally {
    await rm(pasta, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
  }
})
