// node --test tests/pet-scene-foley-browser.mjs
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {chromium} from 'playwright'
import {build,preview} from 'vite'
import {startApi} from './disposable-api.mjs'
import {CITY_PLACES} from '../src/render/cityMap.js'

test('foley em Casa, Pet e bairro com gestos reais', {timeout:240000}, async t=>{
  const root=fileURLToPath(new URL('../',import.meta.url))
  const directory=await mkdtemp(path.join(tmpdir(),'casal-scene-foley-'))
  const outDir=path.join(directory,'dist')
  const api=await startApi(directory)
  let app,browser
  try {
    await build({root,logLevel:'error',build:{outDir,rollupOptions:{input:[
      path.join(root,'index.html'),path.join(root,'tests/city-world.html')]}}})
    app=await preview({root,logLevel:'error',build:{outDir},preview:{host:'127.0.0.1',port:0,
      proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
    browser=await chromium.launch({channel:'chrome'})
    const baseURL='http://127.0.0.1:'+app.httpServer.address().port
    const context=await browser.newContext({baseURL,viewport:{width:1100,height:1250},serviceWorkers:'block'})
    const login=await context.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
    const {token}=await login.json(),headers={Authorization:'Bearer '+token}
    assert.ok((await context.request.post('/api/pet/choose',{headers,data:{species:'gato',name:'Lua'}})).ok())
    await context.addInitScript(token=>{
      localStorage.setItem('casal.token',token)
      let dispatch
      window.contacts=[]
      const traced=(kind,detail,options)=>{
        if(kind==='pet-foley')contacts.push(detail.action)
        if(kind==='pet-foley-stop')contacts.push('stop')
        return dispatch?.(kind,detail,options)
      }
      Object.defineProperty(window,'casalSound',{get:()=>traced,set:fn=>{dispatch=fn}})
    },token)
    const page=await context.newPage()
    page.setDefaultTimeout(15000)
    const decoded=new Set()
    page.on('response',r=>{if(r.ok() && r.url().includes('/sons/foley/'))decoded.add(new URL(r.url()).pathname)})
    const button=name=>page.getByRole('button',{name,exact:true})
    const count=action=>page.evaluate(action=>contacts.filter(s=>s===action).length,action)
    const heard=async action=>{
      try { await page.waitForFunction(action=>contacts.includes(action),action) }
      catch(error){
        const snapshot=await page.evaluate(()=>({contacts,visible:document.visibilityState,
          canvases:[...document.querySelectorAll('canvas')].map(el=>[el.className,el.getBoundingClientRect().top,el.getBoundingClientRect().bottom]),
          status:[...document.querySelectorAll('[role="status"],.notice')].map(el=>el.textContent)}))
        throw new Error(action+' '+JSON.stringify(snapshot),{cause:error})
      }
    }
    for(const flat of [false,true])await t.test('rotina no móvel e edição em '+(flat?'2D':'3D'),async()=>{
      await page.goto('/casa')
      await page.locator('canvas[data-ready],canvas.lot-canvas').first().waitFor()
      if(flat){
        await button('Ver planta').click()
        await page.locator('canvas.lot-canvas').waitFor()
      }
      await page.getByText('Rotinas de Sala',{exact:true}).click()
      await button('Descanso').click()
      const start=button('Começar com Lua')
      await start.click()
      await heard('deitar')
      await page.waitForTimeout(500)
      assert.equal(await count('deitar'),1)
      await button('Encerrar sem bônus').click()
      const edit=button('Reformar')
      await edit.click()
      await heard('stop')
    })
    await t.test('carinho, escova e contato único da bola',async()=>{
      await page.goto('/pet')
      await page.locator('.pet-garden-view[data-renderer="webgl"],.pet-garden-view[data-renderer="fallback"]').waitFor()
      const care=page.getByRole('group',{name:'Cuidados do bichinho'})
      await button('Cuidar de Lua').click()
      await care.getByRole('button',{name:'Carinho',exact:true}).click()
      await heard('carinho')
      await care.getByRole('button',{name:'Escovar',exact:true}).click()
      await heard('escovar')
      await button('Brincar').click()
      await button('Rolar bolinha').click()
      await button('Jogar perto').click()
      await heard('bola')
      await button('Pausar').click()
      await heard('stop')
      assert.equal(await count('carinho'),1)
      assert.equal(await count('escovar'),1)
      assert.equal(await count('bola'),1)
      await page.waitForTimeout(500)
      assert.equal(await count('bola'),1)

      const score=await page.locator('.pet-fetch-score').innerText()
      const canvas=page.locator('.pet-garden-view[data-renderer="webgl"] canvas')
      await canvas.evaluate(element => element.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
      await page.locator('.pet-garden-view[data-renderer="fallback"]').waitFor()
      await button('Tentar abrir a vista giratória').click()
      await canvas.waitFor()
      assert.equal(await page.locator('.pet-fetch-score').innerText(),score)
      assert.equal(await button('Retomar').count(),1)
      assert.equal(await count('bola'),1)
    })
    await t.test('chegada na praça, re-render e troca de pet',async()=>{
      await page.goto('/tests/city-world.html')
      await page.waitForFunction(()=>window.cityTest)
      async function startLeg(){
        await page.evaluate(()=>cityTest.start(.98,'casa','praca',120000))
        await page.waitForFunction(()=>cityTest.state().pose.moving)
      }
      async function arrive(){
        await page.evaluate(()=>cityTest.park('praca',0))
        const door=CITY_PLACES.find(p=>p.code==='praca').door
        await page.waitForFunction(([x,z])=>{
          const pose=cityTest.state().pose
          return !pose.moving && Math.abs(pose.x-x-.5)<.01 && Math.abs(pose.z-z-.5)<.01
        },door)
      }
      await startLeg()
      await arrive()
      assert.equal(await count('forragear'),0)
      await page.keyboard.press('Shift')
      await startLeg()
      await arrive()
      await heard('forragear')
      await page.waitForTimeout(400)
      assert.equal(await count('forragear'),1)
      await page.evaluate(()=>{
        Object.defineProperty(document,'hidden',{value:true,configurable:true})
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await heard('stop')
      await page.evaluate(()=>{
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await startLeg()
      await arrive()
      await page.waitForTimeout(300)
      assert.equal(await count('forragear'),1)
      await page.keyboard.press('Shift')
      await startLeg()
      await arrive()
      await page.waitForFunction(()=>contacts.filter(s=>s==='forragear').length===2)
      const beforeSwap=await count('stop')
      await page.evaluate(()=>cityTest.pet({id:2,species:'coelho',name:'Lua'}))
      await page.waitForFunction(n=>contacts.filter(s=>s==='stop').length>n,beforeSwap)
      assert.equal(await count('forragear'),2)
      await page.reload()
      await page.waitForFunction(()=>window.cityTest)
      await page.keyboard.press('Shift')
      await arrive()
      assert.equal(await count('forragear'),0)
    })
    assert.ok([...decoded].some(path=>path.includes('/ronrom-')),JSON.stringify([...decoded]))
  } finally {
    await browser?.close()
    await app?.close()
    await api.close()
    await rm(directory,{force:true,recursive:true,maxRetries:5})
  }
})
