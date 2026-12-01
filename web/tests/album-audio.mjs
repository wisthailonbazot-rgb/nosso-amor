import assert from 'node:assert/strict'
import {before,after,test} from 'node:test'
import {chromium} from 'playwright'
import {albumServer} from './album-server.mjs'

let browser,url
const cleanup=[]
before(async()=>{
  url=await albumServer({after:fn=>cleanup.push(fn)})
  browser=await chromium.launch({...(process.platform==='win32'?{channel:'chrome'}:{}),
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
})
after(async()=>{await browser?.close();for(const fn of cleanup)await fn()})

const pages=['A','B','C'].map(key=>({key,revision:1,title:key,day:'2026-12-01',body:'',strokes:[],owner_id:1,is_owner:true,shared:false,
  photos:[{id:key,url:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}]}))

// Observe actual decoded sprite slices and their lifetimes at the Web Audio boundary.
function meter() {
  window.events=[]
  window.streams=[]
  window.order=[]
  const mark=type=>order.push({type,time:performance.now()})
  const enabled=Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype,'enabled')
  Object.defineProperty(MediaStreamTrack.prototype,'enabled',{...enabled,set(value){
    enabled.set.call(this,value)
    if(streams.some(s=>s.getAudioTracks().includes(this)))mark(value?'enable':'disable')
  }})
  const connect=MediaStreamAudioSourceNode.prototype.connect
  MediaStreamAudioSourceNode.prototype.connect=function(...args){
    const result=connect.apply(this,args)
    mark('pcm')
    window.atConnection={voices:liveVoices(),tracksEnabled:this.mediaStream.getAudioTracks().some(t=>t.enabled)}
    return result
  }
  window.genericTaps=[]
  let clicked=''
  window.addEventListener('click',e=>{clicked=e.target.textContent},true)
  const tone=OscillatorNode.prototype.start
  OscillatorNode.prototype.start=function(){window.genericTaps.push(clicked);return tone.apply(this,arguments)}
  const mic=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia=async options=>{
    if(window.holdMic)await new Promise(resolve=>{window.releaseMic=resolve})
    let stream=await mic(options)
    if(window.loopback){
      stream.getTracks().forEach(track=>track.stop())
      stream=window.loopback.stream
    }
    streams.push(stream)
    mark('grant')
    return stream
  }
  const decode=BaseAudioContext.prototype.decodeAudioData
  BaseAudioContext.prototype.decodeAudioData=async function(...args){
    const buffer=await decode.apply(this,args)
    if(Math.abs(buffer.duration-18)<.1)window.sprite=buffer
    return buffer
  }
  const proto=AudioBufferSourceNode.prototype,start=proto.start,stop=proto.stop
  const active=new Map()
  window.liveVoices=()=>[...active].filter(([node,end])=>end>node.context.currentTime).length
  proto.start=function(time,offset,duration){
    if(this.buffer && this.buffer===window.sprite){
      window.albumContext=this.context
      const now=this.context.currentTime
      const slot=Math.floor(offset/2)
      const phase=Number(document.querySelector('.ab-volume')?.style.getPropertyValue('--closed'))
      events.push({slot,offset,duration,phase,time:performance.now(),
        overlap:[...active.values()].some(end=>end>now),
        mic:streams.some(s=>s.active),
        micEnabled:streams.some(s=>s.getAudioTracks().some(t=>t.readyState==='live' && t.enabled))})
      if(slot===0 && streams.some(s=>s.active)){
        mark('notice')
        if(window.dropEnded)this.onended=null
        this.addEventListener('ended',()=>mark('ended'),{once:true})
        window.noticeSource=this
        queueMicrotask(()=>window.onNotice?.(this))
      }
      active.set(this,now+duration)
      this.addEventListener('ended',()=>active.delete(this),{once:true})
    }
    return start.apply(this,arguments)
  }
  proto.stop=function(){
    if(this===window.noticeSource)mark('cut')
    active.delete(this)
    return stop.apply(this,arguments)
  }
}

async function fixture(t,{cold=false,reduced=true}={}) {
  const ctx=await browser.newContext({reducedMotion:reduced?'reduce':'no-preference',permissions:['microphone']})
  t.after(()=>ctx.close())
  const page=await ctx.newPage()
  page.setDefaultTimeout(15000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  t.after(()=>assert.deepEqual(errors,[]))
  await page.addInitScript(meter)
  if(cold)await page.addInitScript(()=>{
    const fetchNow=window.fetch.bind(window)
    const gate=new Promise(resolve=>{window.releaseSprite=resolve})
    window.fetch=async (resource,...options)=>{
      if(String(resource).endsWith('/foley.mp3'))await gate
      return fetchNow(resource,...options)
    }
  })
  await page.route('**/api/couple/album',route=>route.fulfill({json:{pages,dictation:true}}))
  await page.route(/\/api\/couple\/album\/[ABC]$/,route=>route.fulfill({json:pages.find(p=>route.request().url().endsWith(p.key))}))
  await page.route('**/album-audio.html',r=>r.fulfill({contentType:'text/html',body:'<main></main><script type="module" src="/tests/album-audio-fixture.jsx"></script>'}))
  await page.goto(url+'album-audio.html',{waitUntil:'commit'})
  await page.locator('.ab-cover').waitFor({timeout:60000})
  await page.locator('.ab-volume article h2').first().waitFor({state:'attached'})
  await page.keyboard.press('Shift')
  if(!cold)await page.waitForFunction(()=>!!window.sprite)
  return {page}
}
const slots=page=>page.evaluate(()=>events.map(e=>e.slot))
const clear=page=>page.evaluate(()=>{events.length=0})
const button=(page,name)=>page.getByRole('button',{name,exact:true})
async function openBook(page){
  await page.locator('.ab-cover').click()
  await page.locator('.ab-open:not(.ab-moving-cover)').waitFor()
}
async function edit(page){
  await openBook(page)
  await page.locator('.ab-left .ab-paper h2').click()
  await page.locator('.ab-editor[open]').waitFor()
  await clear(page)
}

test('Carga fria não repete o contato vencido e movimento reduzido só toca o pouso',async t=>{
  const {page}=await fixture(t,{cold:true})
  await openBook(page)
  await page.evaluate(()=>releaseSprite())
  await page.waitForFunction(()=>!!window.sprite)
  await page.waitForTimeout(120)
  assert.deepEqual(await slots(page),[])
  await page.locator('.ab-scene').press('ArrowLeft')
  await page.waitForFunction(()=>!document.querySelector('.ab-open,.ab-moving-cover'))
  assert.deepEqual(await slots(page),[1])
})

test('Capa mantém o tempo de virada e som de fechamento coincide com contato',async t=>{
  const {page}=await fixture(t,{reduced:false})
  const started=await page.evaluate(()=>performance.now())
  await openBook(page)
  await page.locator('.ab-scene').press('ArrowLeft')
  await page.waitForFunction(()=>!document.querySelector('.ab-open,.ab-moving-cover'))
  const events=await page.evaluate(()=>window.events)
  assert.deepEqual(events.map(e=>e.slot),[0,5,1])
  assert.ok(events[0].phase>0 && events[0].phase<=.92)
  assert.equal(events[1].phase,0)
  assert.equal(events[2].phase,1)
  assert.ok(events[1].time-started>=1430)
  assert.ok(events[2].time-events[1].time>=1430)
})

test('Folha só farfalha com deslocamento e pousa uma vez ao chegar à borda ainda segurada',async t=>{
  const {page}=await fixture(t)
  await openBook(page)
  const b=await page.locator('.ab-volume').boundingBox()
  const x=b.x+b.width*.96,y=b.y+b.height*.65
  await clear(page)
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x-8,y)
  assert.deepEqual(await slots(page),[])
  await page.mouse.move(x-b.width*.21,y)
  const held=await slots(page)
  assert.deepEqual(held,[2])
  await page.waitForTimeout(200)
  assert.deepEqual(await slots(page),held)
  await page.mouse.move(x-b.width*.94,y)
  assert.deepEqual(await slots(page),[2,5])
  await page.mouse.up()
  await page.locator('.ab-left:not([inert]) article[aria-label="Página 3"]').waitFor()
  assert.deepEqual(await slots(page),[2,5])
  assert.equal(await page.evaluate(()=>events.some(e=>e.overlap)),false)
})

test('Editor usa o recorte da ação aplicada e encerra o lápis ao perder contato',async t=>{
  const {page}=await fixture(t)
  await edit(page)
  const title=page.getByRole('textbox',{name:'Título'})
  await title.press('End')
  await title.press('x')
  await title.press('Backspace')
  await button(page,'Escrever').click()
  assert.deepEqual(await slots(page),[7,8])
  await button(page,'Fotografias').click()
  await page.locator('input[type=file]').first().setInputFiles({name:'foto.gif',mimeType:'image/gif',
    buffer:Buffer.from(pages[0].photos[0].url.split(',')[1],'base64')})
  await button(page,'Retirar foto 2').click()
  assert.deepEqual(await slots(page),[7,8,6,4,2])
  await button(page,'Desenhar').click()
  const surf=page.locator('.ab-draw-surface')
  await surf.scrollIntoViewIfNeeded()
  const b=await surf.boundingBox(),x=b.x+b.width*.4,y=b.y+b.height*.4
  await clear(page)
  await page.mouse.move(x,y)
  await page.mouse.down()
  assert.deepEqual(await slots(page),[])
  await page.mouse.move(x+15,y)
  await page.mouse.move(x+32,y)
  await page.mouse.up()
  assert.ok((await slots(page)).length>=1 && (await slots(page)).every(v=>v===7))
  assert.equal(await page.evaluate(()=>liveVoices()),0)
  await button(page,'Desfazer').click()
  assert.equal((await slots(page)).at(-1),8)
  assert.equal(await page.evaluate(()=>events.some(e=>e.overlap)),false)
  await clear(page)
  await button(page,'Cancelar').click()
  await button(page,'Continuar editando').click()
  assert.deepEqual(await slots(page),[6,6])
  await clear(page)
  await page.route('**/api/couple/album/A',r=>r.fulfill({status:409,json:{detail:'Conflito'}}))
  await button(page,'Guardar página').click()
  await page.getByRole('alert').waitFor()
  assert.deepEqual(await slots(page),[])
  await page.route('**/api/couple/album/*',r=>r.fulfill({json:pages[0]}))
  await button(page,'Guardar como nova folha').click()
  await page.locator('.ab-editor').waitFor({state:'detached'})
  assert.deepEqual(await slots(page),[5])
  assert.deepEqual(await page.evaluate(()=>genericTaps),[])
})

test('Ditado toca uma vez após concessão, termina antes do PCM e confirma após soltar o microfone',async t=>{
  const {page}=await fixture(t)
  await edit(page)
  await page.evaluate(()=>{window.holdMic=true})
  await button(page,'Ditar lembrança').click()
  await page.getByText('Preparando microfone…').waitFor()
  const title=page.getByRole('textbox',{name:'Título'})
  await title.press('x')
  assert.deepEqual(await slots(page),[])
  assert.deepEqual(await page.evaluate(()=>order),[])
  await page.evaluate(()=>releaseMic())
  await button(page,'Concluir ditado').waitFor()
  await title.press('y')
  assert.deepEqual(await slots(page),[0])
  assert.deepEqual(await page.evaluate(()=>order.map(e=>e.type)),['grant','disable','notice','ended','pcm','enable'])
  assert.deepEqual(await page.evaluate(()=>atConnection),{voices:0,tracksEnabled:false})
  assert.equal(await page.evaluate(()=>events[0].micEnabled),false)
  assert.equal(await page.evaluate(()=>events[0].duration),.1)
  let wav=false
  await page.route('**/api/couple/album/dictation',route=>{
    wav=route.request().postDataBuffer().includes(Buffer.from('RIFF'))
    return route.fulfill({json:{text:'Lembrança ditada'}})
  })
  await button(page,'Concluir ditado').click()
  await page.waitForFunction(()=>document.querySelector('textarea').value==='Lembrança ditada')
  assert.equal(wav,true)
  assert.deepEqual(await slots(page),[0,6])
  assert.equal(await page.evaluate(()=>events[1].mic),false)
  await title.press('z')
  assert.deepEqual(await slots(page),[0,6,7])
  assert.deepEqual(await page.evaluate(()=>genericTaps),[])
})

test('Foto, mudo e perda de foco respeitam o contato que está ativo',async t=>{
  const {page}=await fixture(t,{reduced:false})
  await openBook(page)
  await clear(page)
  await button(page,'Ampliar foto 1 da página 1').click()
  await button(page,'Fechar foto').click()
  await page.locator('.ab-lightbox').waitFor({state:'detached'})
  assert.deepEqual(await slots(page),[4,5])
  await page.evaluate(()=>window.muteAlbum(true))
  assert.equal(await page.evaluate(()=>liveVoices()),0)
  await button(page,'Ampliar foto 1 da página 1').click()
  await button(page,'Fechar foto').click()
  await page.locator('.ab-lightbox').waitFor({state:'detached'})
  assert.deepEqual(await slots(page),[4,5])
  await page.evaluate(()=>window.muteAlbum(false))
  await clear(page)
  await page.locator('.ab-scene').press('ArrowRight')
  await page.waitForFunction(()=>events.length>0)
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
  await page.locator('.ab-turn').waitFor({state:'detached'})
  await page.waitForTimeout(1350)
  assert.deepEqual(await page.locator('.ab-leaf article').evaluateAll(els=>els.map(el=>el.getAttribute('aria-label'))),['Página 1','Página 2'])
  assert.ok((await slots(page)).every(slot=>slot===2 || slot===3))
  assert.equal(await page.evaluate(()=>liveVoices()),0)
  assert.deepEqual(await page.evaluate(()=>genericTaps),[])
})

test('Cancelar permissão pendente libera o microfone tardio sem som de gravação',async t=>{
  const {page}=await fixture(t)
  await edit(page)
  await page.evaluate(()=>{window.holdMic=true})
  await button(page,'Ditar lembrança').click()
  await page.getByText('Preparando microfone…').waitFor()
  await button(page,'Fotografias').click()
  await page.evaluate(()=>releaseMic())
  await page.waitForFunction(()=>streams.length===1 && !streams[0].active)
  assert.deepEqual(await slots(page),[6])
})

for(const mode of ['mudo','buffer frio']){
  test('Ditado começa direto com '+mode+' e não repete o aviso depois',async t=>{
    const cold=mode==='buffer frio'
    const {page}=await fixture(t,{cold})
    await edit(page)
    if(!cold)await page.evaluate(()=>muteAlbum(true))
    await button(page,'Ditar lembrança').click()
    await button(page,'Concluir ditado').waitFor()
    assert.deepEqual(await page.evaluate(()=>order.map(e=>e.type)),['grant','disable','pcm','enable'])
    if(cold){
      await page.evaluate(()=>releaseSprite())
      await page.waitForFunction(()=>!!window.sprite)
    }else await page.evaluate(()=>muteAlbum(false))
    await page.getByRole('textbox',{name:'Título'}).press('z')
    assert.deepEqual(await slots(page),[])
  })
}

for(const interruption of ['cancelamento','aba oculta','suspensão','ended ausente']){
  test('Aviso interrompido por '+interruption+' não vaza nem prende o ditado',async t=>{
    const {page}=await fixture(t)
    await edit(page)
    await page.evaluate(kind=>{
      window.dropEnded=kind==='ended ausente'
      window.onNotice=source=>{
        if(kind==='suspensão')source.context.suspend()
        if(kind==='cancelamento')document.querySelector('.ab-tools button:nth-child(2)').click()
        if(kind==='aba oculta'){
          Object.defineProperty(document,'hidden',{configurable:true,value:true})
          document.dispatchEvent(new Event('visibilitychange'))
        }
      }
    },interruption)
    await button(page,'Ditar lembrança').click()
    if(interruption==='cancelamento' || interruption==='aba oculta'){
      await page.waitForFunction(()=>streams.length===1 && !streams[0].active)
      const trace=await page.evaluate(()=>order.map(e=>e.type))
      assert.ok(trace.includes('cut'))
      assert.ok(!trace.includes('pcm') && !trace.includes('enable'))
      await page.evaluate(()=>{
        delete document.hidden
        window.onNotice=null
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await button(page,'Escrever').click()
      await button(page,'Ditar lembrança').click()
    }
    await button(page,'Concluir ditado').waitFor()
    if(interruption==='suspensão')await page.evaluate(()=>noticeSource.context.resume())
    const trace=await page.evaluate(()=>order)
    const starts=trace.filter(e=>e.type==='notice')
    const connections=trace.filter(e=>e.type==='pcm')
    assert.equal(starts.length,interruption==='cancelamento' || interruption==='aba oculta'?2:1)
    assert.equal(connections.length,1)
    const cut=trace.findIndex(e=>e.type==='cut')
    assert.ok(cut>=0 && cut<trace.indexOf(connections[0]))
    assert.ok(connections[0].time-starts.at(-1).time<900)
    assert.deepEqual(await page.evaluate(()=>atConnection),{voices:0,tracksEnabled:false})
    assert.ok(await page.evaluate(()=>events.every(e=>!e.micEnabled)))
  })
}

test('Gravador que não consegue retomar libera a faixa e permite tentar de novo',async t=>{
  const {page}=await fixture(t)
  await edit(page)
  await page.evaluate(()=>{
    const resume=AudioContext.prototype.resume
    AudioContext.prototype.resume=function(){
      if(streams.some(s=>s.active) && this!==window.noticeSource?.context){
        AudioContext.prototype.resume=resume
        window.stalled=this
        return new Promise(()=>{})
      }
      return resume.call(this)
    }
  })
  await button(page,'Ditar lembrança').click()
  await page.getByRole('alert').getByText('O gravador não iniciou. Tente ditar novamente.').waitFor({timeout:4000})
  assert.equal(await page.evaluate(()=>stalled.state),'closed')
  assert.equal(await page.evaluate(()=>streams[0].active),false)
  assert.ok(!(await page.evaluate(()=>order.map(e=>e.type))).includes('pcm'))
  await button(page,'Ditar lembrança').click()
  await button(page,'Concluir ditado').waitFor()
  assert.deepEqual(await slots(page),[0,0])
})

test('WAV de retorno contém o sinal de prova posterior e nenhum som do aviso inicial',async t=>{
  const {page}=await fixture(t)
  await edit(page)
  await page.evaluate(()=>{
    const ctx=window.albumContext
    window.loopback=ctx.createMediaStreamDestination()
    const monitor=ctx.createScriptProcessor(512,1,1)
    window.noticePeak=0
    monitor.onaudioprocess=e=>{
      for(const sample of e.inputBuffer.getChannelData(0))noticePeak=Math.max(noticePeak,Math.abs(sample))
    }
    monitor.connect(ctx.destination)
    const connect=GainNode.prototype.connect
    GainNode.prototype.connect=function(destination,...args){
      if(destination===ctx.destination){
        connect.call(this,monitor)
        connect.call(this,loopback)
      }
      return connect.call(this,destination,...args)
    }
  })
  let samples
  await page.route('**/api/couple/album/dictation',route=>{
    const form=route.request().postDataBuffer(),riff=form.indexOf('RIFF')
    const length=form.readUInt32LE(riff+40)
    samples=Array.from({length:length/2},(_,i)=>form.readInt16LE(riff+44+2*i))
    return route.fulfill({json:{text:'Prova de retorno'}})
  })
  await button(page,'Ditar lembrança').click()
  await button(page,'Concluir ditado').waitFor()
  await page.waitForFunction(()=>noticePeak>.005)
  // The same microphone input later receives a known tone, proving the WAV isn't simply muted.
  await page.evaluate(async()=>{
    const tone=albumContext.createOscillator()
    tone.connect(loopback)
    const end=new Promise(resolve=>{tone.onended=resolve})
    tone.start(albumContext.currentTime+.4)
    tone.stop(albumContext.currentTime+.6)
    await end
  })
  await button(page,'Concluir ditado').click()
  await page.waitForFunction(()=>document.querySelector('textarea').value==='Prova de retorno')
  assert.deepEqual(await slots(page),[0,6])
  assert.ok(samples.length>4800)
  assert.ok(samples.slice(0,3200).every(s=>Math.abs(s)<=1),'Os primeiros 200 ms do WAV devem ser silenciosos')
  assert.ok(samples.slice(3200).some(s=>Math.abs(s)>1000),'O tom posterior precisa estar presente')
})
