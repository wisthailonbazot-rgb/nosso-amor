// FURNITURE_SHOTS is the output directory. FURNITURE_BEFORE optionally points
// to an earlier set of GLBs for an A/B with exactly the same showroom renderer.
import assert from 'node:assert/strict'
import {mkdir, readFile, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {FURNITURE_SIZES} from '../../src/render/furnitureSizes.js'

const web=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
const shots=process.env.FURNITURE_SHOTS || await mkdtemp(join(tmpdir(),'showroom-moveis-'))
const cacheDir=await mkdtemp(join(tmpdir(),'showroom-vite-'))
const server=await createServer({root:web,cacheDir,configFile:false,envDir:false,logLevel:'error',
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
let browser
try{
  await server.listen()
  browser=await chromium.launch({channel:process.env.CHROME_PATH?undefined:'chrome',executablePath:process.env.CHROME_PATH,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await browser.newPage({viewport:{width:960,height:760},deviceScaleFactor:1})
  const url=server.resolvedUrls.local[0]
  await page.route('**/material-test.html',route=>route.fulfill({contentType:'text/html',
    body:'<style>*{box-sizing:border-box}body{margin:0}main{width:960px;height:760px}canvas{width:100%;height:100%}</style><main></main>'}))
  await page.addInitScript(()=>{
    window.__THREE_DEVTOOLS__=new EventTarget()
    __THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{if(detail.isScene)window.scenes.push(detail)})
    window.scenes=[]
  })
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('console',m=>{if(m.type()==='error' && /shader|WebGLProgram/i.test(m.text()))errors.push(m.text())})
  let version
  await page.route('**/modelos/moveis/*.glb',async route=>{
    if(version==='antes'){
      const name=new URL(route.request().url()).pathname.split('/').pop()
      await route.fulfill({body:await readFile(join(process.env.FURNITURE_BEFORE,name)),contentType:'model/gltf-binary'})
    }else await route.continue()
  })
  await page.goto(url+'material-test.html')
  const versions=process.env.FURNITURE_BEFORE?['antes','depois']:['depois']
  for(version of versions){
    const dest=join(shots,version);await mkdir(dest,{recursive:true})
    for(const shape of ['sofa','armchair','bed','dresser','aquarium','washer']){
      await page.evaluate(async ({shape,size})=>{
        window.view?.dispose()
        const {mountShowroom}=await import('/src/world/showroomScene.js')
        await new Promise((ready,fail)=>{
          window.view=mountShowroom(document.querySelector('main'),
            {metadata:{shape,width:size[0],height:size[1]}},()=>fail(Error(shape)),ready)
        })
        const scene=window.scenes.findLast(s=>s.getObjectByName(shape))
        // Only the fixture moves the existing key for this grazing-light test.
        scene.children.find(light=>light.isDirectionalLight).position.set(-4.7,2.1,3.3)
      },{shape,size:FURNITURE_SIZES[shape]})
      for(const dir of [0,1,2,3]){
        await page.evaluate(step=>window.view.turn(step),dir?2:0)
        await page.locator('canvas').screenshot({path:join(dest,shape+'-'+dir+'.png')})
      }
    }
  }
  await page.evaluate(()=>window.view.dispose())
  assert.deepEqual(errors,[])
  console.log(shots)
}finally{
  await browser?.close();await server.close()
  await rm(cacheDir,{recursive:true,force:true})
}
