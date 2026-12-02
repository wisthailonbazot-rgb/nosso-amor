// node --test tests/chat-webm-compat-browser.mjs (FFmpeg e Playwright WebKit)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { chromium, devices, webkit } from 'playwright'
import { build, preview } from 'vite'
import { startApi } from './disposable-api.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { windowsHide: true })

async function login(context, slug) {
  const response = await context.request.post('/api/auth/login', { data: { slug, password: 'teste-' + slug } })
  assert.equal(response.status(), 200)
  const { token } = await response.json()
  await context.addInitScript(value => localStorage.setItem('casal.token', value), token)
  return { Authorization: 'Bearer ' + token }
}

async function openChat(context) {
  const page = await context.newPage()
  await page.goto('/chat')
  await page.getByRole('button', { name: 'Tocar', exact: true }).waitFor()
  return page
}

async function legacyRecado(context) {
  const page = await context.newPage()
  await page.goto('/api/health')
  const bytes = await page.evaluate(async () => {
    // Reproduz a escolha do gravador antigo, sem mudar as preferências atuais
    // do app. O Chromium usa apenas o dispositivo de entrada sintético.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    try {
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' })
      const chunks = []
      recorder.ondataavailable = event => chunks.push(event.data)
      const done = new Promise((resolve, reject) => {
        recorder.onstop = resolve
        recorder.onerror = event => reject(event.error)
      })
      recorder.start(250)
      await new Promise(resolve => setTimeout(resolve, 3000))
      recorder.stop()
      await done
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
    } finally {
      stream.getTracks().forEach(track => track.stop())
    }
  })
  await page.close()
  return Buffer.from(bytes)
}

async function play(page) {
  await page.getByRole('button', { name: 'Tocar', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.12, null, { timeout: 18000 })
}

async function microphone(page, dir) {
  page.setDefaultTimeout(20000)
  await page.goto('/perfil')
  await page.getByText('Ajuda com áudio e conexão', { exact: true }).click()
  const start = page.getByRole('button', { name: 'Testar o microfone' })
  await start.waitFor()
  await page.evaluate(() => {
    // Dispositivo de entrada sintético do Chromium. O agente iPhone seleciona
    // a captura PCM do app. A recusa é injetada apenas no segundo ensaio.
    const getMic = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (window.negarMic) throw new DOMException('Bancada', 'NotAllowedError')
      const stream = await getMic(constraints)
      window.micTrack = stream.getAudioTracks()[0]
      return stream
    }
  })
  const files = await readdir(dir)
  const [probe] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/chat/audio/teste'),
    start.click(),
  ])
  assert.equal(probe.status(), 200)
  const { tipo, bytes } = await probe.json()
  assert.equal(tipo, 'wav')
  assert.ok(bytes > 16000, String(bytes))
  await start.waitFor()
  assert.equal(await page.evaluate(() => window.micTrack.readyState), 'ended')
  assert.deepEqual(await readdir(dir), files)
  await page.evaluate(() => { window.negarMic = true })
  await start.click()
  await page.locator('details [role="status"]').filter({ hasText: /microfone/i }).waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /NotAllowedError|\/api\//)
  assert.equal(await page.getByText('Gravação e envio de teste concluídos.').count(), 0)
  return bytes
}

test('recado histórico WebM no player de dois perfis e microfone iPhone em bancada', { timeout: 240000 }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'chat-webm-'))
  const outDir = path.join(dir, 'dist')
  let api, app, safari, chrome
  try {
    api = await startApi(dir)
    await build({ root, logLevel: 'error', build: { outDir } })
    app = await preview({ root, logLevel: 'error', build: { outDir }, preview: { port: 0, host: '127.0.0.1',
      proxy: { '/api': api.api, '/media': api.api, '/ws': { target: api.api, ws: true } } } })
    const baseURL = 'http://127.0.0.1:' + app.httpServer.address().port
    chrome = await chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
    safari = await webkit.launch()
    const sender = await chrome.newContext({ baseURL })
    const receiver = await safari.newContext({ ...devices['iPhone 12'], baseURL })
    const headers = await login(sender, 'ele')
    const receiverHeaders = await login(receiver, 'ela')
    const original = await legacyRecado(sender)
    assert.equal(original.readUInt32BE(0), 0x1a45dfa3)
    const posted = await sender.request.post('/api/chat/audio', { headers, multipart: {
      duration_ms: '3000', file: { name: 'antigo.webm', mimeType: 'audio/webm', buffer: original },
    } })
    assert.equal(posted.status(), 200)
    const { id } = await posted.json()
    const history = await receiver.request.get('/api/chat', { headers: receiverHeaders })
    const [{ media }] = (await history.json()).items
    const url = new URL(media, baseURL)
    const compat = new URL(url)
    compat.searchParams.set('compat', 'aac')
    const storage = path.join(dir, 'media')
    const files = await readdir(storage)
    assert.equal(files.length, 1)
    for (const token of ['', 'invalido', headers.Authorization.slice(7)]) {
      const anon = new URL(compat)
      anon.searchParams.set('token', token)
      assert.equal((await receiver.request.get(anon.href)).status(), 401)
    }
    const native = await openChat(sender)
    await play(native)
    await native.waitForFunction(() => document.querySelector('audio').ended)
    assert.equal(await native.locator('audio').evaluate(el => new URL(el.currentSrc).searchParams.has('compat')), false)
    const player = await openChat(receiver)
    assert.deepEqual(await readdir(storage), files, 'Nenhuma conversão até o toque no WebKit')
    await player.locator('audio').evaluate(el => {
      el.addEventListener('timeupdate', () => { window.maxSeconds = Math.max(window.maxSeconds || 0, el.currentTime) })
    })
    await play(player)
    await player.getByRole('button', { name: 'Pausar' }).click()
    const paused = await player.locator('audio').evaluate(el => [el.paused, el.currentTime])
    assert.ok(paused[0] && paused[1] > 0)
    await play(player)
    try {
      await player.waitForFunction(() => document.querySelector('audio').ended)
    } catch (error) {
      const state = await player.locator('audio').evaluate(el => ({
        paused: el.paused, time: el.currentTime, duration: el.duration, error: el.error?.code,
        compatible: new URL(el.currentSrc).searchParams.has('compat'),
      }))
      throw new Error('O áudio não chegou ao fim: ' + JSON.stringify(state), { cause: error })
    }
    assert.equal(await player.locator('audio').evaluate(el => new URL(el.currentSrc).searchParams.get('compat')), 'aac')
    const maxSeconds = await player.evaluate(() => window.maxSeconds)
    assert.ok(maxSeconds > 2.4, 'Progresso medido no WebKit: ' + maxSeconds)
    t.diagnostic('WebKit chegou ao fim; último progresso medido: ' + maxSeconds.toFixed(3) + ' s')
    await play(player)
    await player.getByRole('button', { name: 'Pausar' }).click()

    const full = await receiver.request.get(compat.href)
    assert.equal(full.status(), 200)
    assert.equal(full.headers()['content-type'], 'audio/mp4')
    assert.match(full.headers()['cache-control'], /private.*no-store/)
    const aac = await full.body()
    const range = value => receiver.request.get(compat.href, { headers: { Range: value } })
    const part = await range('bytes=17-80')
    assert.equal(part.status(), 206)
    assert.equal(part.headers()['content-range'], 'bytes 17-80/' + aac.length)
    assert.deepEqual(await part.body(), aac.subarray(17, 81))
    assert.equal((await range('bytes=' + aac.length + '-')).status(), 416)
    assert.deepEqual(await (await receiver.request.get(url.href)).body(), original)
    assert.equal((await receiver.request.get(url.pathname + '?compat=aac')).status(), 401)
    assert.equal((await receiver.request.get('/media/.chat-aac-v1/' +
      path.basename(url.pathname, '.webm') + '.m4a' + url.search)).status(), 404)
    const decoded = path.join(dir, 'recebido.m4a')
    await writeFile(decoded, aac)
    const stream = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', decoded])).streams[0]
    assert.equal(stream.codec_name, 'aac')
    assert.equal(stream.profile, 'LC')
    const pcm = ffmpeg(['-i', decoded, '-f', 'f32le', 'pipe:1'])
    let energy = 0
    for (let i = 0; i < pcm.length; i += 4) energy += pcm.readFloatLE(i) ** 2
    assert.ok(Math.sqrt(energy / (pcm.length / 4)) > 0.01)
    // Um decoder pode anunciar suporte, aceitar play() e ficar em zero.
    // Aqui só o WebM trava. O botão e o decoder AAC continuam sendo reais.
    await native.reload()
    await native.locator('audio').evaluate(el => {
      const play = el.play.bind(el)
      el.canPlayType = () => 'probably'
      el.play = () => new URL(el.src).searchParams.has('compat') ? play() : Promise.resolve()
    })
    await native.getByRole('button', { name: 'Tocar', exact: true }).click()
    await native.getByRole('button', { name: 'Pausar' }).click()
    await native.waitForTimeout(4800) // além do prazo da tentativa cancelada
    assert.equal(await native.locator('audio').evaluate(el => new URL(el.src).searchParams.has('compat')), false)
    await play(native)
    assert.equal(await native.locator('audio').evaluate(el => new URL(el.currentSrc).searchParams.get('compat')), 'aac')
    await native.waitForFunction(() => document.querySelector('audio').ended)
    const micContext = await chrome.newContext({ ...devices['iPhone 12'], baseURL })
    await login(micContext, 'ela')
    t.diagnostic('Captura iPhone em Chromium com entrada sintética, WAV de ' +
      await microphone(await micContext.newPage(), storage) + ' bytes')
    const deleted = await sender.request.delete('/api/chat/' + id, { headers })
    assert.equal(deleted.status(), 200)
    assert.equal((await receiver.request.get(compat.href)).status(), 404)
    assert.equal((await receiver.request.get(url.href)).status(), 404)
    assert.deepEqual(await readdir(path.join(storage, '.chat-aac-v1')), [])
    t.diagnostic('WebM original ' + original.length + ' bytes; cópia AAC-LC ' + aac.length + ' bytes')
  } finally {
    await chrome?.close()
    await safari?.close()
    await app?.close()
    await api?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})
