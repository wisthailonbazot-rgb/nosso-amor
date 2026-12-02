// node --test tests/chat-media-history-browser.mjs (ffmpeg e ffprobe no PATH).
// CHAT_SAFARI_AAC também aceita o caminho do original usado no simulador iOS 26:
// https://github.com/Pechst1/ConversationalLanguageLearning/blob/60b6dc5a4d228663b6277fe1c22585f65f9c4515/tests/fixtures/audio/ios-mp4-4s-sliced.mp4
// SHA-256 4978e9ea123b6aebb7690e753e2e7a1cfaddee21510d3f3bde631ad97a7a3b0c
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {chromium,devices,webkit} from 'playwright'
import {build,preview} from 'vite'
import {startApi} from './disposable-api.mjs'

function ffmpeg(args) {
  return execFileSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error',...args],{windowsHide:true})
}

function streams(file) {
  return JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file],
    {windowsHide:true,encoding:'utf8'})).streams
}

// Apenas o dispositivo de entrada e o encoder do Safari são emulados. Os
// callbacks entregam AAC real para a UI, que monta e envia seu próprio FormData.
function emulateSafariRecorder(encoded) {
  Object.defineProperty(window,'AudioContext',{value:undefined})
  Object.defineProperty(window,'webkitAudioContext',{value:undefined})
  Object.defineProperty(navigator,'mediaDevices',{value:{
    getUserMedia:async () => ({getTracks:() => [{kind:'audio',stop() {}}]}),
  }})
  window.MediaRecorder = class {
    static isTypeSupported(type) { return type.startsWith('audio/mp4') }
    constructor(stream,options) {
      this.mimeType = options.mimeType
      this.state = 'inactive'
    }
    start() {
      this.state = 'recording'
      queueMicrotask(() => this.onstart?.())
    }
    stop() {
      this.state = 'inactive'
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
      this.ondataavailable({data:new Blob([bytes],{type:this.mimeType})})
      this.onstop()
    }
  }
}

async function chooseFile(page,label,accept,capture,file) {
  await page.getByRole('button',{name:'Foto ou vídeo'}).click()
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('.foto-menu label').filter({hasText:label}).click(),
  ])
  assert.equal(await chooser.element().getAttribute('accept'),accept)
  assert.equal(await chooser.element().getAttribute('capture'),capture)
  await chooser.setFiles(file)
}

async function posted(page,kind,action) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method()==='POST' && new URL(r.url()).pathname==='/api/chat/'+kind),
    action(),
  ])
  assert.equal(response.status(),200,'Upload '+kind)
  assert.equal((await response.json()).type,kind)
}

async function bytesAndRange(page,url,mime) {
  // Fetch dentro da página controlada pelo SW. Confere cabeçalhos e os bytes
  // do intervalo contra o corpo completo que chegou ao perfil destinatário.
  const result = await page.evaluate(async url => {
    const full = await fetch(url,{cache:'no-store'})
    const part = await fetch(url,{cache:'no-store',headers:{Range:'bytes=17-80'}})
    const bytes = new Uint8Array(await full.arrayBuffer())
    const chunk = new Uint8Array(await part.arrayBuffer())
    return {full:full.status,part:part.status,type:full.headers.get('Content-Type'),
      partType:part.headers.get('Content-Type'),range:part.headers.get('Content-Range'),
      chunk:Array.from(chunk), bytes:Array.from(bytes)}
  },url)
  const bytes = Buffer.from(result.bytes)
  assert.equal(result.full,200)
  assert.equal(result.part,206)
  assert.equal(result.type,mime)
  assert.equal(result.partType,mime)
  assert.equal(result.range,'bytes 17-80/'+bytes.length)
  assert.deepEqual(Buffer.from(result.chunk),bytes.subarray(17,81))
  return bytes
}

test('histórico com dois perfis, service worker, MP4/AAC, filme e seletor da câmera', {timeout:180000},async t => {
  const root = fileURLToPath(new URL('../',import.meta.url))
  const dir = await mkdtemp(path.join(tmpdir(),'casal-chat-media-'))
  const outDir = path.join(dir,'dist')
  let api, app, safari, chrome
  try {
    const audio = process.env.CHAT_SAFARI_AAC || path.join(dir,'tom.m4a')
    const video = path.join(dir,'galeria.mp4'), photo = path.join(dir,'camera.jpg')
    if (!process.env.CHAT_SAFARI_AAC) ffmpeg(['-f','lavfi','-i','sine=frequency=660:duration=2:sample_rate=48000',
      '-c:a','aac','-movflags','+empty_moov+default_base_moof','-frag_duration','250000','-f','mp4',audio])
    const audioStreams = streams(audio)
    assert.deepEqual(audioStreams.map(s => s.codec_name),['aac'])
    const recordingSeconds = Math.max(1,Math.round(Number(audioStreams[0].duration)))
    assert.ok(Number.isFinite(recordingSeconds),'Duração da amostra AAC')
    const source = await readFile(audio)
    assert.equal(source.toString('ascii',4,8),'ftyp')
    ffmpeg(['-f','lavfi','-i','testsrc2=size=160x96:rate=15:duration=2','-f','lavfi','-i',
      'sine=frequency=330:duration=2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',video])
    ffmpeg(['-f','lavfi','-i','color=c=red:s=144x96','-frames:v','1',photo])
    api = await startApi(dir)
    await build({root,logLevel:'error',build:{outDir}})
    app = await preview({root,logLevel:'error',build:{outDir},preview:{host:'127.0.0.1',port:0,
      proxy:{'/api':api.api,'/media':api.api,'/ws':{target:api.api,ws:true}}}})
    const baseURL = 'http://127.0.0.1:'+app.httpServer.address().port
    safari = await webkit.launch()
    chrome = await chromium.launch({channel:'chrome'})
    async function profile(browser,device,slug) {
      const context = await browser.newContext({...devices[device],baseURL,serviceWorkers:'allow'})
      const login = await context.request.post('/api/auth/login',{data:{slug,password:'teste-'+slug}})
      assert.equal(login.status(),200)
      const {token} = await login.json()
      await context.addInitScript(value => localStorage.setItem('casal.token',value),token)
      if (browser===safari) await context.addInitScript(emulateSafariRecorder,source.toString('base64'))
      const page = await context.newPage()
      page.setDefaultTimeout(16000)
      await page.goto('/chat')
      await page.getByRole('button',{name:'Foto ou vídeo'}).waitFor()
      if (await page.evaluate(() => 'serviceWorker' in navigator)) {
        await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'))
      } else {
        assert.equal(browser,safari,'O Chrome deve testar a página sob controle do SW')
        t.diagnostic('O WebKit instalado não expõe serviceWorker.')
      }
      return page
    }
    const sender = await profile(safari,'iPhone 13','ele')
    const receiver = await profile(chrome,'Pixel 7','ela')
    await posted(sender,'audio',async () => {
      await sender.getByRole('button',{name:'Gravar áudio'}).click()
      await sender.getByText('gravando… ' + recordingSeconds + 's',{exact:true}).waitFor()
      await sender.getByRole('button',{name:'enviar',exact:true}).click()
    })
    const play = receiver.getByRole('button',{name:'Tocar',exact:true})
    await play.click()
    await receiver.waitForFunction(() => document.querySelector('audio')?.currentTime > .1)
    const audioUrl = await receiver.locator('audio').getAttribute('src')
    assert.ok(source.equals(await bytesAndRange(receiver,audioUrl,'audio/mp4')),'O chat alterou os bytes de áudio')
    const pcm = await receiver.evaluate(async url => {
      const ctx = new AudioContext()
      try {
        const decoded = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer())
        const samples = decoded.getChannelData(0)
        let energy = 0
        for (const sample of samples) energy += sample * sample
        return {seconds:decoded.duration, rms:Math.sqrt(energy/samples.length)}
      } finally { await ctx.close() }
    },audioUrl)
    assert.ok(pcm.seconds > .2 && pcm.rms > .001,JSON.stringify(pcm))
    t.diagnostic('AAC recebido: '+source.length+' bytes; '+pcm.seconds.toFixed(2)+' s; RMS '+pcm.rms.toFixed(3))

    await posted(sender,'video',() => chooseFile(sender,'Escolher vídeo','video/*',null,video))
    const player = receiver.locator('video.msg-video')
    await player.waitFor()
    assert.ok(await player.evaluate(el => el.controls && el.playsInline))
    const movieBytes = await bytesAndRange(receiver,await player.getAttribute('src'),'video/mp4')
    const resultMovie = path.join(dir,'recebido.mp4')
    await writeFile(resultMovie,movieBytes)
    assert.deepEqual(streams(resultMovie).map(s => s.codec_name),['h264','aac'])
    await player.focus()
    await receiver.keyboard.press('Space')
    await receiver.waitForFunction(() => {
      const v = document.querySelector('video.msg-video')
      return v.currentTime > .15 && v.videoWidth===160 && v.videoHeight===96
    })
    const colors = await player.evaluate(v => {
      const c = document.createElement('canvas')
      c.width=16; c.height=12
      const ctx = c.getContext('2d')
      ctx.drawImage(v,0,0,16,12)
      return new Set(ctx.getImageData(0,0,16,12).data).size
    })
    assert.ok(colors>10,'Quadro de vídeo sem o padrão de cores')
    await bytesAndRange(receiver,await player.getAttribute('poster'),'image/jpeg')

    await posted(receiver,'image',() => chooseFile(receiver,'Tirar foto agora','image/*','environment',photo))
    const img = sender.locator('img.msg-img')
    await img.waitFor()
    await img.evaluate(el => el.decode())
    const conversation = sender.url()
    await img.click()
    const viewer = sender.getByRole('dialog', { name: 'Foto da conversa' })
    const photoInDialog = viewer.getByRole('img')
    await photoInDialog.waitFor()
    await bytesAndRange(sender, await photoInDialog.getAttribute('src'), 'image/jpeg')
    assert.equal(sender.url(), conversation)
    await viewer.getByRole('button', { name: 'Ampliar' }).click()
    await viewer.getByRole('button', { name: 'Ajustar à tela' }).waitFor()
    const picture = await photoInDialog.evaluate(async img => {
      await img.decode()
      const ctx=document.createElement('canvas').getContext('2d')
      ctx.drawImage(img,0,0)
      return [img.naturalWidth,img.naturalHeight,...ctx.getImageData(2,2,1,1).data]
    })
    await viewer.getByRole('button', { name: 'Fechar foto' }).click()
    await viewer.waitFor({ state: 'hidden' })
    assert.deepEqual(picture.slice(0,2),[144,96])
    assert.ok(picture[2]>225 && picture[3]<25 && picture[4]<25)
    for (const page of [sender,receiver]) {
      await page.reload()
      for (const selector of ['audio','video.msg-video','img.msg-img']) {
        await page.locator(selector).waitFor({state:'attached'})
        assert.equal(await page.locator(selector).count(),1)
      }
      const cachePaths = await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return null
        const keys = []
        for (const name of await caches.keys()) {
          for (const request of await (await caches.open(name)).keys()) keys.push(new URL(request.url).pathname)
        }
        return keys
      })
      if (cachePaths) {
        assert.ok(cachePaths.includes('/index.html'),'O SW não armazenou a entrada do build')
        assert.ok(cachePaths.some(p => p.startsWith('/assets/') && p.endsWith('.js')))
        assert.deepEqual(cachePaths.filter(p => p.startsWith('/media/') || p.startsWith('/api/')),[])
      }
    }
    await receiver.getByRole('button',{name:'Tocar',exact:true}).click()
    await receiver.waitForFunction(() => document.querySelector('audio')?.currentTime > .1)
  } finally {
    await chrome?.close()
    await safari?.close()
    await app?.close()
    await api?.close()
    await rm(dir,{recursive:true,force:true,maxRetries:4})
  }
})
