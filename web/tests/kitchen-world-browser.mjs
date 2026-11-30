import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './disposable-api.mjs'

test('cozinha 3D: giro por toque, estação por nome e perda de contexto durante a partida', {timeout:150000}, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(),'cozinha-3d-'))
  const api = await startApi(dir)
  let vite, browser
  try {
    vite = await createServer({logLevel:'error',cacheDir:path.join(dir,'vite'),server:{host:'127.0.0.1',port:0,
      proxy:{'/api':{target:api.api},'/ws':{target:api.api.replace('http:','ws:'),ws:true}}}})
    await vite.listen()
    const origin='http://127.0.0.1:'+vite.httpServer.address().port
    browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader','--disable-dev-shm-usage']})
    const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1.5,hasTouch:true,isMobile:true})
    const login=await context.request.post(origin+'/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
    assert.equal(login.status(),200)
    const {token}=await login.json()
    await context.addInitScript(token=>{
      localStorage.setItem('casal.token',token)
      localStorage.setItem('casal:cozinha-visto','1')
    },token)
    const page=await context.newPage()
    const errors=[],actions=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.method()==='POST' && r.url().endsWith('/acao')) actions.push(r.postDataJSON())})
    await page.goto(origin+'/jogos')
    await page.locator('.jogos-tabs').getByRole('button',{name:'Cozinha',exact:true}).click()
    await page.getByRole('button',{name:'Jogar sozinho'}).click()
    const stage=page.locator('.kitchen-viewport[data-ready]')
    await stage.waitFor({timeout:40000})
    const pin=stage.locator('[data-guide]').first()
    await pin.waitFor()
    await stage.scrollIntoViewIfNeeded()
    const labelPosition=()=>pin.evaluate(el=>[parseInt(el.style.left,10),parseInt(el.style.top,10)])
    await page.waitForFunction(()=>document.querySelector('.kitchen-pin[data-guide]')?.style.left)
    const before=await labelPosition()
    const rect=await stage.boundingBox()
    const x=rect.x+rect.width*.24,y=rect.y+rect.height*.62
    const cdp=await context.newCDPSession(page)
    for(const [type,dx,dy] of [['touchStart',0,0],['touchMove',18,1],['touchMove',46,4],['touchMove',79,8],['touchEnd',0,0]]) {
      await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x+dx,y:y+dy}]})
    }
    await page.waitForTimeout(180)
    const after=await labelPosition()
    assert.ok(Math.hypot(after[0]-before[0],after[1]-before[1])>7,'a etiqueta acompanha a câmera')
    assert.equal(actions.length,0,'girar nunca manda o cozinheiro andar')
    await page.getByRole('button',{name:'Centralizar',exact:true}).click()
    await pin.waitFor()
    const selected=Number(await pin.getAttribute('data-station'))
    const reply=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/acao'))
    await pin.tap()
    assert.equal((await reply).status(),200)
    assert.equal(actions.length,1)
    assert.equal(actions[0].estacao,selected)
    const current=async()=> (await(await context.request.get(origin+'/api/games/cozinha',{headers:{Authorization:'Bearer '+token}})).json()).partida
    const game=(await current()).id
    const proof=process.env.KITCHEN_PREVIEW_DIR
    if(proof){await mkdir(proof,{recursive:true});await page.locator('.kitchen-board').screenshot({path:path.join(proof,'cozinha-celular.png')})}
    await page.setViewportSize({width:812,height:375})
    await page.waitForTimeout(120)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await stage.locator('canvas').evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
    await page.getByRole('button',{name:'Tentar cozinha em 3D'}).waitFor()
    await page.locator('canvas.cozinha-canvas').waitFor()
    assert.equal((await current()).id,game)
    await page.getByRole('button',{name:'Tentar cozinha em 3D'}).click()
    await stage.waitFor()
    await page.getByRole('button',{name:'Ver em 2D',exact:true}).click()
    await page.locator('canvas.cozinha-canvas').waitFor()
    assert.equal((await current()).id,game)
    assert.deepEqual(errors,[])
    t.diagnostic('Um gesto de órbita, uma ação na estação certa e a mesma partida nas duas vistas.')
  } finally {
    await browser?.close()
    await vite?.close()
    await api.close()
    await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200})
  }
})
