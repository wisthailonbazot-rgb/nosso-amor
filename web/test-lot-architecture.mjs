import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const web = path.dirname(fileURLToPath(import.meta.url))
const executable = [
  process.env.LOT_TEST_BROWSER, chromium.executablePath(),
  process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(p => p && existsSync(p))

test('WebGL real: corte em quatro vistas, vãos, pintura incremental e orçamento do lote', {
  skip: !executable && 'Defina LOT_TEST_BROWSER com um Chromium instalado', timeout: 120000,
}, async () => {
  const server = await createServer({ root:web, configFile:false, logLevel:'error',
    server:{host:'127.0.0.1',port:0,hmr:false}, optimizeDeps:{include:['three'],entries:['tests/lot-architecture.html']} })
  let browser
  try {
    await server.listen()
    browser=await chromium.launch({executablePath:executable,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
    const page=await browser.newPage({viewport:{width:1320,height:900},deviceScaleFactor:1})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.location().url+' '+msg.text())})
    await page.goto(server.resolvedUrls.local[0]+'tests/lot-architecture.html')
    await page.waitForFunction(()=>!!window.lotQA,{},{timeout:30000}).catch(e=>{throw new Error(errors.join('\n') || e.message)})
    const checks=await page.evaluate(()=>window.lotQA.renderChecks())
    assert.equal(checks.length,4)
    await page.waitForLoadState('networkidle')
    await page.evaluate(()=>window.lotQA.ready())
    const stats=await page.evaluate(()=>window.lotQA.measure())
    assert.ok(stats.color.calls<=40)
    assert.ok(stats.shadowCalls>0)
    const edited=await page.evaluate(()=>window.lotQA.stress())
    assert.ok(edited.color.calls<=40 && edited.edgeCount>=100 && edited.tileCount>=400)
    console.log('Lote WebGL:',JSON.stringify({base:stats,editado:edited}))
    assert.equal(await page.evaluate(()=>window.lotQA.furnished()),48)
    if(process.env.LOT_ARCHITECTURE_SHOTS){
      const dir=path.resolve(process.env.LOT_ARCHITECTURE_SHOTS)
      await mkdir(dir,{recursive:true})
      for(const [name,region,period,q] of [
        ['terreno','lote','tarde',0],['casa','casa','manha',0],['esquadrias','janela','manha',0],
        ['lago','lago','tarde',0],['varanda','varanda','tarde',2],['noite','casa','noite',3],
        ['giro-90','casa','tarde',1],['giro-180','casa','manha',2],
      ]){
        await page.evaluate(([r,p,a])=>window.lotQA.draw(r,p,a),[region,period,q])
        await page.locator('canvas').screenshot({type:'jpeg',quality:93,path:path.join(dir,'lote-3d-'+name+'.jpg')})
      }
      await page.setViewportSize({width:390,height:490})
      await page.evaluate(()=>window.lotQA.draw('sala','manha',0))
      await page.locator('canvas').screenshot({type:'jpeg',quality:95,path:path.join(dir,'lote-3d-sala-mobile.jpg')})
      await page.setViewportSize({width:1320,height:900})
      await page.evaluate(()=>window.lotQA.samplePartitions())
      await page.waitForLoadState('networkidle')
      await page.evaluate(()=>window.lotQA.draw('divisorias','manha',0))
      await page.locator('canvas').screenshot({type:'jpeg',quality:93,path:path.join(dir,'lote-3d-divisorias.jpg')})
    }
    assert.deepEqual(await page.evaluate(()=>window.lotQA.dispose()),{geometries:0,textures:0})
    assert.deepEqual(errors.filter(e=>!e.includes('favicon')),[])
  } finally {
    await browser?.close()
    await server.close()
  }
})
