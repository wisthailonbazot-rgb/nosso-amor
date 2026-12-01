import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './disposable-api.mjs'

test('Perfil permite ouvir a amostra e distingue a conexão perdida da gravação', {timeout:120000}, async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'casal-voz-perfil-'))
  const api=await startApi(dir)
  let server, browser
  try {
    server=await createServer({logLevel:'error',cacheDir:path.join(dir,'vite'),server:{host:'127.0.0.1',port:0,
      proxy:{'/api':api.api,'/ws':{target:api.api.replace('http:','ws:'),ws:true}}}})
    await server.listen()
    const origin='http://127.0.0.1:'+server.httpServer.address().port
    browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']})
    const context=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone']})
    const login=await context.request.post(origin+'/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
    const {token}=await login.json()
    await context.addInitScript(t=>localStorage.setItem('casal.token',t),token)
    const page=await context.newPage()
    const sent=[]
    page.on('request',r=>{if(r.method()==='POST' && new URL(r.url()).pathname.startsWith('/api/chat/'))sent.push(new URL(r.url()).pathname)})
    await page.goto(origin+'/perfil')
    const help = page.getByText('Ajuda com áudio e conexão', { exact: true })
    await help.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Testar o microfone' }).count(), 0)
    await help.click()
    const check=page.getByRole('button',{name:'Testar conexão'})
    await check.click()
    await page.getByText(/Conexão funcionando/).waitFor()
    await page.route('**/api/health',r=>r.abort('internetdisconnected'))
    await check.click()
    await page.getByText(/Não foi possível conectar/).waitFor()
    await page.unroute('**/api/health')
    await page.getByRole('button',{name:'Testar o microfone',exact:true}).click()
    const playback=page.locator('audio#amostra-microfone')
    await playback.waitFor()
    await page.getByText('Gravação e envio de teste concluídos.').waitFor()
    const end=await playback.evaluate(async el=>{
      await el.play()
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Amostra parou')),9000)
        el.addEventListener('ended',()=>{clearTimeout(timer);resolve(el.currentTime)},{once:true})
      })
    })
    assert.ok(end>1,'a amostra foi reproduzida até o fim')
    assert.deepEqual(sent,['/api/chat/audio/teste'])
  } finally { await browser?.close(); await server?.close(); await api.close(); await rm(dir,{recursive:true,force:true,maxRetries:3}) }
})
