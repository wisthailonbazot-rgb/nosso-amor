// Benchmark the production /casa route with real GLBs and an isolated 44-item layout.
// LOT_BENCH_DIST can point to a previously built version. Each repetition is cold.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build,preview} from 'vite'
import {chromium} from 'playwright'
import {FURNITURE_SIZES} from '../../src/render/furnitureSizes.js'
import {startApi} from '../disposable-api.mjs'

const furnishings={
  sala:'sofa coffee_table armchair rug tv speaker shelf lamp frame'.split(' '),
  quarto:'bed wardrobe nightstand dresser mirror clock floor_cushion vanity petbed'.split(' '),
  cozinha:'fridge stove dining_table chair chair washer microwave vase flowers'.split(' '),
  varanda:'bench table stool chair desk bookcase_narrow lamp aquarium'.split(' '),
  quintal:'pool tree picnic_table garden gardenstool hammock swing petbowl birdhouse'.split(' '),
}
const web=fileURLToPath(new URL('../../',import.meta.url))
const temp=await mkdtemp(join(tmpdir(),'lote-rede-'))
let api,app,browser,bedAttempts=0
const switching=Boolean(process.env.LOT_BENCH_SWITCH)
const fault={name:'bed-503',configurePreviewServer(server){
  server.middlewares.use((req,res,next)=>{
    if(switching && req.url==='/modelos/moveis/bed.glb' && ++bedAttempts===1){
      res.writeHead(503,{'Cache-Control':'no-store'}).end('temporariamente indisponível')
    }else next()
  })
}}
try{
  const outDir=process.env.LOT_BENCH_DIST || join(temp,'web')
  if(!process.env.LOT_BENCH_DIST || process.env.LOT_BENCH_BUILD)await build({root:web,logLevel:'error',build:{outDir}})
  api=await startApi(temp)
  app=await preview({root:web,plugins:[fault],logLevel:'error',build:{outDir},preview:{host:'127.0.0.1',port:0,
    proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
  browser=await chromium.launch({channel:'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  for(let iteration=0;iteration<Number(process.env.LOT_BENCH_RUNS || 1);iteration++){
    const ctx=await browser.newContext({baseURL:'http://127.0.0.1:'+app.httpServer.address().port,
      viewport:{width:390,height:800},serviceWorkers:'block'})
    const login=await ctx.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
    assert.ok(login.ok())
    const {token}=await login.json()
    const house=await (await ctx.request.get('/api/house',{headers:{Authorization:'Bearer '+token}})).json()
    let id=0
    for(const room of house.rooms){
      room.unlocked=true
      const used=new Set()
      room.items=furnishings[room.code].map(shape=>{
        const [w,d]=FURNITURE_SIZES[shape]
        for(let row=0;row<=room.h-d;row++)for(let col=0;col<=room.w-w;col++){
          const cells=Array.from({length:w*d},(_,i)=>(row+Math.floor(i/w))*room.w+col+i%w)
          if(cells.some(cell=>used.has(cell)))continue
          cells.forEach(cell=>used.add(cell))
          return {id:++id,code:'fixture_'+shape,shape,w,d,col,row,dir:0}
        }
        throw Error('Sem espaço para '+shape+' em '+room.code)
      })
    }
    assert.equal(id,44)
    await ctx.route('**/api/house',route=>route.fulfill({json:house}))
    await ctx.addInitScript(token=>{
      localStorage.setItem('casal.token',token)
      window.__THREE_DEVTOOLS__=new EventTarget()
      window.painted=new Map()
      __THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{
        if(!detail.isScene)return
        let movable
        detail.onAfterRender=()=>{
          if(painted.size===44)return
          movable ||= detail.children.find(g=>g.children.some(n=>n.userData.lotHit?.kind==='item'))
          for(const n of movable?.children || []){
            const h=n.userData.lotHit
            if(h && !n.userData.lightweight && !painted.has(h.item.id))painted.set(h.item.id,{room:h.room.code,shape:h.item.shape,ms:performance.now()})
          }
        }
      })
    },token)
    const page=await ctx.newPage(),cdp=await ctx.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:220,downloadThroughput:1500000/8,uploadThroughput:750000/8,connectionType:'cellular3g'})
    bedAttempts=0
    const inflight=new Set(),requested=[]
    let peak=0
    cdp.on('Network.requestWillBeSent',({requestId,request})=>{
      if(!request.url.includes('/modelos/moveis/'))return
      requested.push(request.url.split('/').pop());inflight.add(requestId)
      peak=Math.max(peak,inflight.size)
    })
    cdp.on('Network.loadingFinished',({requestId})=>inflight.delete(requestId))
    cdp.on('Network.loadingFailed',({requestId})=>inflight.delete(requestId))
    page.on('pageerror',err=>console.error(err.message))
    await page.goto('/casa',{waitUntil:'domcontentloaded',timeout:120000})
    const measureRoom=Boolean(process.env.LOT_BENCH_ROOM)
    if(measureRoom){
      await page.locator('.world-drawing canvas[data-ready]').waitFor()
      await page.waitForTimeout(500)
      const quarto=page.getByRole('group',{name:'Cômodos'}).getByRole('button',{name:'Quarto',exact:true})
      await quarto.evaluate(el=>el.addEventListener('click',()=>{window.roomClick=performance.now()},{once:true}))
      await quarto.click()
      await page.locator('.world-drawing').scrollIntoViewIfNeeded()
    }
    if(switching){
      await page.waitForFunction(()=>painted.size>=1,null,{timeout:120000})
      const beforeSwitch=requested.slice()
      await page.getByRole('group',{name:'Cômodos'}).getByRole('button',{name:'Quarto',exact:true}).click()
      await page.getByText('1 móvel em versão leve.',{exact:true}).waitFor()
      assert.equal(bedAttempts,1)
      const afterRoom=requested.slice(beforeSwitch.length)
      assert.ok(afterRoom.includes('bed.glb'))
      await page.getByRole('button',{name:'Recarregar modelos',exact:true}).click()
      const beforeOverview=requested.length
      await page.getByRole('button',{name:'Ver lote',exact:true}).click()
      await page.waitForFunction(()=>painted.size===44,null,{timeout:160000})
      assert.equal(bedAttempts,2)
      console.log('Troca de cômodo:',afterRoom,'; lote:',requested.slice(beforeOverview,beforeOverview+8))
      await page.getByText('Todos os móveis em cena estão carregados.',{exact:true}).waitFor()
    }
    await page.waitForFunction(()=>painted.size===44,null,{timeout:160000})
    const times=await page.evaluate(()=>{
      const models=performance.getEntriesByType('resource').filter(r=>r.name.includes('/modelos/moveis/'))
      const zero=Math.min(...models.map(r=>r.startTime)), all=[...painted.values()], sala=all.filter(n=>n.room==='sala')
      return {firstRequest:zero,sofa:all.find(n=>n.shape==='sofa').ms,sala:Math.max(...sala.map(n=>n.ms)),all:Math.max(...all.map(n=>n.ms)),
        bytes:models.reduce((sum,r)=>sum+r.encodedBodySize,0),
        quarto:window.roomClick?Math.max(...all.filter(n=>n.room==='quarto').map(n=>n.ms))-roomClick:undefined,
        bed:window.roomClick?all.find(n=>n.shape==='bed').ms-roomClick:undefined}
    })
    assert.equal(new Set(requested).size,requested.length-(switching?1:0))
    console.log(JSON.stringify({iteration,peak,...times,order:requested}))
    if(switching)assert.ok(peak<=4,'limite de quatro formas em trânsito: '+peak)
    await ctx.close()
  }
}finally{
  await browser?.close();await app?.close();await api?.close();await rm(temp,{recursive:true,force:true,maxRetries:3})
}
