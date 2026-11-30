import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {chromium} from 'playwright'
import {createServer} from 'vite'

const root=fileURLToPath(new URL('../',import.meta.url))
test('folhas de porta, estofado e passagem em duas vistas', {timeout:90000},async t=>{
  const cacheDir=await mkdtemp(path.join(tmpdir(),'lot-door-cache-'))
  const server=await createServer({root,cacheDir,configFile:false,logLevel:'error',
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null},optimizeDeps:{include:['three','three/addons/loaders/GLTFLoader.js'],entries:[]}})
  let browser
  try{
    await server.listen()
    browser=await chromium.launch({channel:'chrome'})
    const page=await browser.newPage()
    await page.route('**/door.html',r=>r.fulfill({contentType:'text/html',body:'<link rel="icon" href="data:,"><canvas></canvas>'}))
    await page.goto(server.resolvedUrls.local[0]+'door.html')
    await page.evaluate(async()=>{
      const {proveDoors}=await import('/tests/lot-door-clearance.js')
      window.qa=await proveDoors(document.querySelector('canvas'))
    })
    const shots=process.env.LOT_DOOR_SHOTS
    const reports=[]
    for(const name of ['vizinha','reconstruida','modular']){
      const report=await page.evaluate(n=>qa.setup(n),name)
      reports.push(report)
      if(shots)await mkdir(shots,{recursive:true})
      for(const [angle,match] of [[0,false],[1,false],...(shots && name==='reconstruida'?[[0,true]]:[])]){
          const data=await page.evaluate(([q,m,c])=>qa.draw(q,m,c),[angle,match,Boolean(shots)])
          if(shots)
          await writeFile(path.join(shots,name+'-'+(match?'galaxy':angle*90)+'.png'),Buffer.from(data,'base64'))
      }
    }
    t.diagnostic(JSON.stringify(reports))
    if(shots)await writeFile(path.join(shots,'medidas.json'),JSON.stringify(reports,null,2))
    assert.equal(reports[0].legal,true)
    assert.equal(reports[1].legal,false)
    assert.equal(reports[2].legal,true)
    assert.deepEqual(reports.map(r=>r.contact),[0,0,0])
    for(const report of reports)assert.ok(report.clearWidth>=.65,report.which+' largura '+report.clearWidth)
    await page.evaluate(()=>qa.dispose())
  }finally{await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true})}
})
