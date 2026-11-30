// Run with node tests/furniture3d/capture.mjs. CHROME_PATH optionally selects a browser.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir,readFile,writeFile } from 'node:fs/promises'
import { dirname,join,resolve,sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here=dirname(fileURLToPath(import.meta.url)),web=resolve(here,'../..')
const previewDir=join(web,'public/modelos/previas')
await mkdir(previewDir,{recursive:true})
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname
  if(pathname==='/'){
    res.setHeader('content-type','text/html; charset=utf-8')
    return res.end('<!doctype html><script type="importmap">'+JSON.stringify({imports:{
      three:'/node_modules/three/build/three.module.js','three/addons/':'/node_modules/three/examples/jsm/'
    }})+'</script>')
  }
  if(process.env.FURNITURE_BEFORE && /^\/before\/(sofa|armchair|bed|rug)\.glb$/.test(pathname)){
    try {return res.writeHead(200,{'Content-Type':'model/gltf-binary'}).end(await readFile(join(process.env.FURNITURE_BEFORE,pathname.split('/').at(-1))))}
    catch {return res.writeHead(404).end()}
  }
  const allowed=['/src/world/furniture3d.js','/src/world/furniture/tailoring.js','/src/render/furnitureSizes.js','/tests/furniture3d/preview.mjs']
  if(!allowed.includes(pathname) && !['/node_modules/three/','/modelos/moveis/','/modelos/previas/'].some(s=>pathname.startsWith(s))){
    return res.writeHead(404).end()
  }
  const file=resolve(web,'.'+(pathname.startsWith('/modelos/')?'/public':'')+pathname)
  if(!file.startsWith(web+sep))return res.writeHead(404).end()
  try {
    const bytes=await readFile(file)
    const mime=file.endsWith('.glb')?'model/gltf-binary':file.endsWith('.webp')?'image/webp':'text/javascript'
    res.writeHead(200,{'Content-Type':mime}).end(bytes)
  } catch {res.writeHead(404).end()}
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
let browser
try{
  const executablePath=[
    process.env.CHROME_PATH,
    process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome','/usr/bin/chromium'
  ].find(p=>p && existsSync(p))
  browser=await chromium.launch({executablePath,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  const shapes=await page.evaluate(async()=>{
    window.fixture=await import('/tests/furniture3d/preview.mjs')
    return window.fixture.shapes
  })
  const missing=[],ready=[]
  for(const shape of shapes){
    try{
      const image=await page.evaluate(async shape=>{
        const front=await window.fixture.thumbnail(shape)
        for(let dir=1;dir<4;dir++)await window.fixture.thumbnail(shape,dir,false)
        return front
      },shape)
      if(!image) throw Error('imagem vazia')
      await writeFile(join(previewDir,shape+'.webp'),Buffer.from(image,'base64'))
      ready.push(shape)
    }catch(error){missing.push({shape,erro:error.message})}
  }
  const saveSheet=async (name,shapes,turns)=>{
    const encoded=await page.evaluate(([names,turns])=>window.fixture.contactSheet(names,turns),[shapes,turns])
    await writeFile(join(here,name+'.png'),Buffer.from(encoded,'base64'))
  }
  await saveSheet('catalogo',ready,false)
  await saveSheet('rotacoes',['sofa','bed','washer','frame_couple','mirror','hammock'].filter(s=>ready.includes(s)),true)
  if(process.env.FURNITURE_BEFORE) {
    const pair=await page.evaluate(()=>window.fixture.compareCloseups())
    await writeFile(join(here,'estofados-antes-depois.png'),Buffer.from(pair,'base64'))
  }
  await writeFile(join(here,'verificacao.json'),JSON.stringify({render:'Three.js WebGL2',dimensoes:[224,224],geradas:ready.length,vistasVerificadas:ready.length*4,ausentes:missing},null,2)+'\n')
  await page.evaluate(()=>window.fixture.shutdown())
  console.log(ready.length+' prévias exportadas; '+missing.length+' ausentes.')
  if(missing.length) process.exitCode=1
}finally{
  await browser?.close()
  await new Promise(done=>server.close(done))
}
