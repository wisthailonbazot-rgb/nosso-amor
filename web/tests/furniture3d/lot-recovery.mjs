import assert from 'node:assert/strict'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {chromium} from 'playwright'
import {build,preview} from 'vite'
import {startApi} from '../disposable-api.mjs'

test('503 apenas no sofá em /casa, recuperação por teclado e online', {timeout:180000},async t=>{
  const root=fileURLToPath(new URL('../../',import.meta.url))
  const temp=await mkdtemp(join(tmpdir(),'casa-modelo-'))
  let api,app,browser,delaySofa=false,notifyStart,notifyClose
  const delayedStart=new Promise(resolve=>{notifyStart=resolve})
  const delayedClose=new Promise(resolve=>{notifyClose=resolve})
  // Stall a real response body so the server can observe the browser abort.
  const delayed={name:'delayed-sofa',configurePreviewServer(server){
    server.middlewares.use((req,res,next)=>{
      if(!delaySofa || req.url!=='/modelos/moveis/sofa.glb')return next()
      delaySofa=false
      res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':1024})
      res.write('glTF')
      res.on('close',()=>notifyClose(!res.writableEnded))
      notifyStart()
    })
  }}
  t.after(async()=>{
    await browser?.close()
    await app?.close()
    await api?.close()
    await rm(temp,{recursive:true,force:true,maxRetries:4})
  })
  api=await startApi(temp)
  const outDir=join(temp,'web')
  await build({root,logLevel:'error',build:{outDir}})
  app=await preview({root,plugins:[delayed],logLevel:'error',build:{outDir},preview:{host:'127.0.0.1',port:0,
    proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
  browser=await chromium.launch({channel:'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const ctx=await browser.newContext({baseURL:'http://127.0.0.1:'+app.httpServer.address().port,
    viewport:{width:390,height:800},hasTouch:true,serviceWorkers:'block'})
  const login=await ctx.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
  assert.ok(login.ok())
  const {token}=await login.json(),headers={Authorization:'Bearer '+token}
  assert.ok((await ctx.request.post('/api/pet/choose',{headers,data:{species:'gato',name:'Mingau'}})).ok())
  async function saved(){
    const {rooms}=await (await ctx.request.get('/api/house',{headers})).json()
    return rooms.map(({code,revision,items,tiles,partitions,floor,wall})=>({code,revision,items,tiles,partitions,floor,wall}))
  }
  const original=await saved()
  await ctx.addInitScript(token=>{
    localStorage.setItem('casal.token',token)
    window.__THREE_DEVTOOLS__=new EventTarget()
    __THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{if(detail.isScene)window.lotScene=detail})
    window.sceneItems=()=>{
      const nodes=[]
      window.lotScene?.traverse(n=>{const hit=n.userData.lotHit
        if(hit?.kind==='item' || hit?.kind==='pet')nodes.push({kind:hit.kind,id:hit.pet?.id ?? hit.item?.id,
          name:n.name,uuid:n.uuid,proxy:!!n.userData.lightweight,position:n.position.toArray()})
      })
      return nodes
    }
  },token)
  const page=await ctx.newPage(),errors=[],requests=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',req=>{if(/\/modelos\/moveis\/.*\.glb/.test(req.url()))requests.push(new URL(req.url()).pathname)})
  let fail=true,attempts=0,hold=null
  await page.route('**/modelos/moveis/sofa.glb',async route=>{
    attempts++
    if(hold)await hold
    if(fail)await route.fulfill({status:503,body:'temporariamente indisponível'})
    else await route.continue()
  })
  const snap=()=>page.evaluate(()=>sceneItems())
  const others=nodes=>nodes.filter(n=>n.name!=='sofa').map(({kind,id,uuid})=>({kind,id,uuid}))
  const button=page.getByRole('button',{name:'Recarregar modelos',exact:true})
  const canvas=page.locator('.world-drawing canvas[data-ready]')
  const capture=async name=>{
    if(!process.env.HOUSE_SCREENSHOT_DIR)return
    await mkdir(process.env.HOUSE_SCREENSHOT_DIR,{recursive:true})
    await page.locator('.world-house').screenshot({path:join(process.env.HOUSE_SCREENSHOT_DIR,name+'.png')})
  }
  await page.goto('/casa')
  await canvas.waitFor()
  await page.getByText('1 móvel em versão leve.',{exact:true}).waitFor()
  await page.waitForFunction(()=>sceneItems().some(n=>n.kind==='pet') && sceneItems().filter(n=>n.kind==='item').length>=4)
  const first=await snap(),sofa=first.find(n=>n.name==='sofa'),baseline=others(first)
  assert.ok(sofa.proxy && baseline.length>=4)
  assert.equal(first.filter(n=>n.proxy).length,1)
  assert.equal(attempts,1)
  await page.getByRole('button',{name:'Ver lote',exact:true}).click()
  await page.getByRole('button',{name:'Sala',exact:true}).first().click()
  await capture('sofa-leve')
  const otherRequests=requests.filter(path=>!path.endsWith('/sofa.glb'))
  let unblock
  hold=new Promise(done=>{unblock=done})
  await button.focus();await page.keyboard.press('Enter')
  await page.getByText('Recarregando modelos…',{exact:true}).waitFor()
  await page.evaluate(()=>{for(let i=0;i<4;i++)dispatchEvent(new Event('online'))})
  assert.equal((await snap()).find(n=>n.name==='sofa').uuid,sofa.uuid)
  unblock();hold=null
  await page.getByText('1 móvel em versão leve.',{exact:true}).waitFor()
  assert.equal(attempts,2)
  assert.equal((await snap()).find(n=>n.name==='sofa').uuid,sofa.uuid)
  fail=false
  await ctx.setOffline(true);await ctx.setOffline(false)
  await page.getByText('Todos os móveis em cena estão carregados.',{exact:true}).waitFor()
  await capture('sofa-recuperado')
  const last=await snap(),real=last.find(n=>n.name==='sofa')
  assert.ok(real && !real.proxy && real.uuid!==sofa.uuid)
  assert.deepEqual(real.position,sofa.position)
  assert.deepEqual(others(last),baseline)
  assert.equal(last.length,first.length)
  assert.equal(attempts,3)
  assert.deepEqual(requests.filter(path=>!path.endsWith('/sofa.glb')),otherRequests)
  assert.deepEqual(await saved(),original)
  assert.ok(await canvas.isVisible())
  const reconnectAttempts=attempts
  // Re-enter a degraded lot and also recover using only the keyboard.
  fail=true
  await page.reload()
  await page.getByText('1 móvel em versão leve.',{exact:true}).waitFor()
  await page.waitForFunction(()=>sceneItems().some(n=>n.kind==='pet') && sceneItems().filter(n=>n.kind==='item').length>=4)
  const again=others(await snap())
  fail=false
  await button.focus();await page.keyboard.press('Space')
  await page.getByText('Todos os móveis em cena estão carregados.',{exact:true}).waitFor()
  assert.equal(attempts,reconnectAttempts+2)
  assert.deepEqual(others(await snap()),again)
  assert.deepEqual(await saved(),original)
  delaySofa=true
  await page.reload({waitUntil:'domcontentloaded'})
  await canvas.waitFor()
  await delayedStart
  await page.getByRole('button',{name:'Planta 2D',exact:true}).click()
  assert.ok(await delayedClose,'o servidor viu a conexão encerrar antes do fim do GLB')
  await page.getByRole('button',{name:'Abrir em 3D',exact:true}).click()
  await page.waitForFunction(()=>sceneItems().filter(n=>n.name==='sofa' && !n.proxy).length===1)
  assert.equal(attempts,reconnectAttempts+4)
  assert.deepEqual(await saved(),original)
  assert.deepEqual(errors,[])
  t.diagnostic('Primeira visita: '+reconnectAttempts+' tentativas do sofá; segunda: 2. Transferência atrasada abortada ao sair e recuperada ao reabrir. Demais modelos e pet conservaram os UUIDs em cada recuperação; revisão e layout idênticos.')
})
