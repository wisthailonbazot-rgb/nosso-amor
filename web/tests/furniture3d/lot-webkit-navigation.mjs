// Exercise the actual release bundle, same-origin presentation server and disposable API.
import assert from 'node:assert/strict'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {build, preview} from 'vite'
import {webkit} from 'playwright'
import {startApi} from '../disposable-api.mjs'
import {fillTestLot} from './lot-layout-fixture.mjs'

const web=fileURLToPath(new URL('../../',import.meta.url))
const temp=await mkdtemp(join(tmpdir(),'lot-webkit-'))
const dist=process.env.LOT_WEBKIT_DIST || join(temp,'web')
let api,server,browser,layout,mode,slowDestination=false,served=[]
const pending=new Set(),failures=[]
const trace=Boolean(process.env.LOT_WEBKIT_TRACE)
const fixture={name:'lot-navigation-fixture',configurePreviewServer(app){
  app.middlewares.use(async(req,res,next)=>{
    // WebKit cancels this pending response when the document is replaced.
    if(req.url==='/__fixture_texture_boundary')return
    if(req.url==='/cidade' && slowDestination){
      await delay(600)
      return next()
    }
    if(req.url==='/api/house' && layout){
      res.setHeader('Content-Type','application/json')
      return res.end(JSON.stringify(layout))
    }
    if(!/^\/modelos\/moveis\/\w+\.glb$/.test(req.url))return next()
    const name=req.url.split('/').pop()
    served.push(name)
    if(mode==='fault' && name==='plant_big.glb'){
      res.writeHead(503,{'Cache-Control':'no-store'})
      return res.end('unavailable')
    }
    if(mode==='corrupt' && name==='plant_big.glb'){
      res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'model/gltf-binary'})
      return res.end('glTF truncated')
    }
    if(mode==='badpng' && name==='plant_big.glb'){
      const bytes=await readFile(join(dist,'modelos','moveis',name))
      const jsonLength=bytes.readUInt32LE(12)
      const gltf=JSON.parse(bytes.toString('utf8',20,20+jsonLength))
      const view=gltf.bufferViews[gltf.images[0].bufferView]
      const start=20+jsonLength+8+(view.byteOffset || 0)
      bytes.fill(0,start,start+view.byteLength)
      res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'model/gltf-binary'})
      return res.end(bytes)
    }
    if(['pass','fault','corrupt','badpng'].includes(mode) || (mode==='textures' && name==='sofa.glb'))return next()
    const bytes=await readFile(join(dist,'modelos','moveis',name))
    if(res.destroyed)return
    // The response stays open until the browser cancels it.
    if(mode==='body'){
      res.writeHead(200,{'Content-Length':bytes.length,'Content-Type':'model/gltf-binary','Cache-Control':'no-store'})
      res.write(bytes.subarray(0,8))
    }else res.setHeader('Cache-Control','no-store')
    pending.add(res)
    res.on('close',()=>pending.delete(res))
  })
}}
try{
  if(!process.env.LOT_WEBKIT_DIST)await build({root:web,logLevel:'error',build:{outDir:dist}})
  api=await startApi(temp)
  server=await preview({root:web,plugins:[fixture],logLevel:'error',build:{outDir:dist},
    preview:{host:'127.0.0.1',port:0,proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
  const origin='http://127.0.0.1:'+server.httpServer.address().port
  const login=await fetch(api.api+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({slug:'ele',password:'teste-ele'})})
  assert.equal(login.status,200)
  const {token}=await login.json()
  layout=await (await fetch(api.api+'/api/house',{headers:{Authorization:'Bearer '+token}})).json()
  fillTestLot(layout,{sala:'sofa speaker plant_big coffee_table armchair rug tv lamp frame'})
  browser=await webkit.launch()
  for(const scenario of (process.env.LOT_WEBKIT_CASES || 'spa-body,document-body,spa-headers,document-headers,slowdocument-body,slowdocument-headers,fault,corrupt,badpng,audit,document-textures,active-textures,spa-textures').split(',')){
    const [navigation,stage]=scenario.split('-')
    const ctx=await browser.newContext({baseURL:origin,viewport:{width:980,height:820},serviceWorkers:'block'})
    const page=await ctx.newPage(),js=[],native=[],requests=[]
    let returnedModels
    const textureEvents=[]
    page.on('console',message=>{
      if(message.text().startsWith('LOT_IMAGE '))textureEvents.push(message.text().slice(10))
    })
    page.setDefaultTimeout(18000)
    const tag=(type,...data)=>{if(trace)console.log(type,scenario,...data)}
    page.on('pageerror',e=>{native.push({name:e.name,message:e.message,stack:e.stack});tag('pageerror',e.message,e.stack)})
    page.on('console',m=>{
      if(m.text().startsWith('LOT_JS ')){js.push(m.text());tag('js',m.text())}
      if(m.type()==='error')tag('console',m.text(),m.location())
      if(m.text().startsWith('LOT_TRACE '))tag('trace',m.text())
    })
    page.on('requestfailed',r=>{if(r.url().includes('/modelos/moveis/'))tag('failed',r.url(),r.failure())})
    page.on('request',r=>{if(r.url().includes('/modelos/moveis/'))requests.push(new URL(r.url()).pathname.split('/').pop())})
    if(stage==='textures')await ctx.addInitScript(({navigation})=>{
      const objectURL=URL.createObjectURL.bind(URL)
      URL.createObjectURL=blob=>{
        const url=objectURL(blob)
        if(location.pathname==='/casa' && blob.type==='image/png')console.log('LOT_IMAGE object '+url)
        return url
      }
      // Let WebKit cancel a real outstanding request at document replacement.
      // At that boundary the GLB has arrived but its parser still needs to run.
      if(navigation==='document'){
        const arrayBuffer=Response.prototype.arrayBuffer
        let boundary
        Response.prototype.arrayBuffer=async function(){
          const bytes=await arrayBuffer.call(this)
          if(this.url.includes('/modelos/moveis/')){
            boundary ||= fetch('/__fixture_texture_boundary').catch(()=>{})
            window.hasTextureBody=true
            await boundary
            console.log('LOT_IMAGE parse '+this.url.split('/').pop())
          }
          return bytes
        }
      }
      const decode=window.createImageBitmap.bind(window)
      const held=new Set()
      let resume
      const gate=new Promise(done=>{resume=done})
      window.resumeFurnitureDecode=resume
      window.createImageBitmap=async function(blob,...options){
        const pending=decode(blob,...options)
        if(location.pathname!=='/casa' || blob.type!=='image/png')return pending
        console.log('LOT_IMAGE decode')
        if(navigation==='active' && !window.leavingDuringDecode){
          window.leavingDuringDecode=true
          location.assign('/cidade')
        }
        const bitmap=await pending
        if(navigation==='spa'){
          held.add(bitmap)
          window.heldBitmaps=held.size
          await gate
        }
        return bitmap
      }
      const close=ImageBitmap.prototype.close
      ImageBitmap.prototype.close=function(){
        if(held.delete(this))window.heldBitmaps=held.size
        return close.call(this)
      }
    },{navigation})
    await ctx.addInitScript(({token,trace})=>{
      localStorage.setItem('casal.token',token)
      window.lotDocument=Math.random()
      window.__THREE_DEVTOOLS__=new EventTarget()
      __THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{if(detail.isScene)window.lotScene=detail})
      window.sceneItems=()=>{
        const models=[]
        window.lotScene?.traverse(node=>{
          if(node.userData.lotHit?.kind==='item')models.push({name:node.name,uuid:node.uuid,light:!!node.userData.lightweight})
        })
        return models
      }
      for(const name of ['error','unhandledrejection'])addEventListener(name,e=>{
        const reason=e.reason || e.error
        console.log('LOT_JS '+JSON.stringify({name,url:location.pathname,message:reason?.message || e.message,stack:reason?.stack}))
      })
      if(trace){
        for(const name of ['pagehide','pageshow'])addEventListener(name,e=>console.log('LOT_TRACE '+name+' '+location.pathname+' persisted='+e.persisted))
        const original=window.fetch
        window.fetch=function(url,options){
          if(String(url).includes('/modelos/moveis/')){
            console.log('LOT_TRACE fetch '+url+' '+new Error().stack.split('\n').slice(0,9).join('\n'))
            options?.signal?.addEventListener('abort',()=>console.log('LOT_TRACE abort '+url),{once:true})
          }
          return original.apply(this,arguments)
        }
      }
    },{token,trace})
    mode=stage || navigation;served=[];slowDestination=false
    let initialDoc
    if(navigation==='audit'){
      mode='pass'
      await page.goto('/casa',{waitUntil:'domcontentloaded'})
      await page.waitForFunction(()=>{
        const main=document.querySelector('main'),text=main?.innerText.trim() || ''
        return (text.length>23 && !/^carregando[^\n]*$/i.test(text)) || main?.querySelector('canvas,textarea')
      })
      await page.waitForTimeout(400)
      await page.goto('/cidade',{waitUntil:'domcontentloaded'})
      await page.locator('.city-places').waitFor()
      assert.ok(requests.length>0,'a auditoria passou pela carga real dos móveis')
    }else{
      await page.goto('/cidade',{waitUntil:'domcontentloaded'})
      const link=page.locator('.city-places a[href="/casa"]')
      await link.waitFor()
      initialDoc=await page.evaluate(()=>lotDocument)
      await link.click()
      await page.waitForURL('**/casa')
      if(navigation!=='active')await page.locator('.world-drawing canvas[data-ready]').waitFor()
    }
    if(stage==='textures'){
      if(navigation==='document'){
        await page.waitForFunction(()=>window.hasTextureBody)
        await page.goto('/cidade',{waitUntil:'domcontentloaded'})
      }else if(navigation==='spa'){
        await page.waitForFunction(()=>window.heldBitmaps===4)
        await page.goBack({waitUntil:'commit'})
      }
      await page.waitForURL('**/cidade',{waitUntil:'domcontentloaded'})
      await page.locator('.city-places').waitFor()
      if(navigation==='spa'){
        await page.evaluate(()=>resumeFurnitureDecode())
        await page.waitForFunction(()=>window.heldBitmaps===0)
      }
      console.log(scenario,JSON.stringify({textureEvents,js,native}))
      assert.deepEqual(native,[])
      assert.equal(textureEvents.filter(s=>s.startsWith('object ')).length,0)
      const decodes=textureEvents.filter(s=>s==='decode').length
      if(navigation==='document'){
        assert.ok(textureEvents.includes('parse sofa.glb'))
        assert.equal(decodes,0,'o documento em descarte não inicia decodificação')
      }else if(navigation==='active')assert.ok(decodes>0)
      else assert.equal(decodes,4,'as quatro texturas reais do sofá')
      assert.equal(pending.size,0)
    }else if(['fault','corrupt','badpng'].includes(navigation)){
      await page.getByText('1 móvel em versão leve.',{exact:true}).waitFor()
      assert.equal(served.filter(s=>s==='plant_big.glb').length,1)
      await page.waitForFunction(()=>sceneItems().length===44)
      const first=await page.evaluate(()=>sceneItems())
      const proxy=first.filter(n=>n.light)
      assert.deepEqual(proxy.map(n=>n.name),['plant_big'])
      const unchanged=items=>items.filter(n=>n.name!=='plant_big').map(n=>n.uuid).sort()
      const firstDownloads=[...served]
      mode='pass'
      await page.getByRole('button',{name:'Recarregar modelos'}).click()
      await page.getByText('Todos os móveis em cena estão carregados.',{exact:true}).waitFor()
      const last=await page.evaluate(()=>sceneItems())
      assert.equal(last.length,44)
      assert.ok(last.every(n=>!n.light))
      assert.notEqual(last.find(n=>n.name==='plant_big').uuid,proxy[0].uuid)
      assert.deepEqual(unchanged(last),unchanged(first))
      assert.deepEqual(served.slice(firstDownloads.length),['plant_big.glb'])
    }else if(navigation!=='audit'){
      await page.waitForTimeout(400)
      const before=[...served]
      assert.deepEqual([...before].sort(),['sofa.glb','speaker.glb'])
      assert.equal(pending.size,2)
      slowDestination=navigation==='slowdocument'
      if(navigation==='spa')await page.goBack({waitUntil:'commit'})
      else await page.goto('/cidade',{waitUntil:'domcontentloaded'})
      await page.locator('.city-places').waitFor()
      assert.equal((await page.evaluate(()=>lotDocument))===initialDoc,navigation==='spa')
      await page.waitForTimeout(350)
      assert.deepEqual(served,before,'Nenhum GLB novo chegou ao servidor durante a saída')
      assert.equal(pending.size,0,'O WebKit encerrou as respostas em trânsito')
      assert.deepEqual([...requests].sort(),[...before].sort(),'Nenhuma transferência nova começou durante a saída')
      if(stage==='body' && navigation!=='slowdocument'){
        mode='pass'
        if(navigation==='spa')await page.goForward({waitUntil:'commit'})
        else await page.goBack({waitUntil:'commit'})
        await page.waitForURL('**/casa')
        await page.locator('.world-drawing canvas[data-ready]').waitFor()
        await page.waitForFunction(()=>sceneItems().length===44 && sceneItems().every(n=>!n.light))
        returnedModels=await page.evaluate(()=>sceneItems().length)
      }
    }
    console.log(scenario,JSON.stringify({js,native,requests:requests.length,ongoing:pending.size,returnedModels}))
    failures.push(...js,...native)
    await ctx.close()
    slowDestination=false
  }
  assert.deepEqual(failures,[])
}finally{
  for(const res of pending)res.destroy()
  await browser?.close();await server?.close();await api?.close()
  await rm(temp,{recursive:true,force:true,maxRetries:3})
}
