import assert from 'node:assert/strict'
import test from 'node:test'
import {existsSync} from 'node:fs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
import {checkGardenTurns} from './tests/garden-orbit.mjs'

const executablePath=[process.env.CITY_TEST_BROWSER,chromium.executablePath(),
  join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>p && existsSync(p))
const angle=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)))

test('Órbita com entrada nativa em WebGL', {timeout:180000,skip:!executablePath},async t=>{
  const cacheDir=await mkdtemp(join(tmpdir(),'camera-orbit-'))
  t.after(()=>rm(cacheDir,{recursive:true,force:true,maxRetries:3}))
  const server=await createServer({root:fileURLToPath(new URL('.',import.meta.url)),
    configFile:false,envDir:false,cacheDir,logLevel:'error',plugins:[react()],
    optimizeDeps:{entries:['tests/camera-orbit.jsx']},server:{host:'127.0.0.1',port:0,watch:null,hmr:false}})
  await server.listen();t.after(()=>server.close())
  const browser=await chromium.launch({executablePath,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  t.after(()=>browser.close())
  for(const name of ['house','city','garden','shop'])await t.test(name,async t=>{
    const page=await browser.newPage({viewport:{width:500,height:680},hasTouch:true,reducedMotion:'reduce'})
    t.after(()=>page.close())
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.addInitScript(()=>{
      window.__THREE_DEVTOOLS__=new EventTarget()
      __THREE_DEVTOOLS__.addEventListener('observe',({detail})=>{
        if(detail.isScene)detail.onBeforeRender=(renderer,scene,camera)=>{
          window.renderScene=scene;window.renderCamera=camera
        }
      })
    })
    await page.route('**/orbit.html*',route=>route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width, initial-scale=1"><style>main{position:relative;height:410px}body{margin:0}</style><main></main><script type="module" src="/tests/camera-orbit.jsx"></script>'}))
    await page.goto(server.resolvedUrls.local[0]+'orbit.html?'+name)
    const wait=async fn=>page.waitForFunction(fn,undefined,{timeout:15000}).catch(e=>{throw Error(errors.join('\n') || e.message)})
    await wait(()=>window.renderCamera && window.orbitTest)
    if(name==='shop')await page.getByRole('button',{name:'Girar móvel à direita'}).waitFor()
    if(name==='garden')await page.getByRole('button',{name:'Ver de perto'}).waitFor()
    const canvas=page.locator('canvas').first(),r=await canvas.boundingBox()
    let start={x:r.x+r.width*.23,y:r.y+r.height*.31}
    if(name==='city'){
      // Begin on an actionable target so a stray tap on release would select the market.
      const marker=page.locator('button[data-place="mercado"]')
      start=await marker.evaluate(el=>{
        const r=el.getBoundingClientRect()
        return {x:r.left+r.width/2,y:r.top+r.height/2}
      })
      assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('button')?.dataset.place,start),'mercado')
    }
    const sample=()=>page.evaluate(()=>orbitTest.sample())
    const events=()=>page.evaluate(()=>orbitTest.events)
    const touch=await page.context().newCDPSession(page)
    const fingers=(type,points)=>touch.send('Input.dispatchTouchEvent',{type,
      touchPoints:points.map(([x,y],id)=>({x,y,id}))})
    const before=await sample()
    const finger=name==='city' || name==='garden'
    if(finger)await fingers('touchStart',[[start.x,start.y]])
    else {await page.mouse.move(start.x,start.y);await page.mouse.down()}
    let previous=before
    for(const delta of [14,35]){
      if(finger)await fingers('touchMove',[[start.x+delta,start.y+delta*.4]])
      else await page.mouse.move(start.x+delta,start.y+delta*.4)
      await page.waitForFunction(yaw=>Math.abs(orbitTest.sample().yaw-yaw)>.045,previous.yaw)
      const current=await sample()
      assert.ok(angle(previous.yaw,current.yaw)<.5,'giro intermediário enquanto pressionado')
      previous=current
    }
    if(finger)await fingers('touchEnd',[])
    else await page.mouse.up()
    assert.ok(previous.pitch>before.pitch+.04)
    assert.ok(Math.hypot(...previous.position.map((v,i)=>v-before.position[i]))>.1)
    assert.deepEqual(await events(),[])
    if(name==='house' || name==='city'){
      assert.equal(previous.span,before.span)
      // Repeat with the other input device and cross an axis of the lot.
      if(finger){
        await page.mouse.move(start.x,start.y);await page.mouse.down()
        await page.mouse.move(start.x+62,start.y);await page.mouse.up()
      }else{
        await fingers('touchStart',[[start.x,start.y]])
        await fingers('touchMove',[[start.x+62,start.y]])
        await fingers('touchEnd',[])
      }
      const secondDrag=await sample()
      assert.ok(angle(previous.yaw,secondDrag.yaw)>.6)
      previous=secondDrag
      const x=r.x+r.width*.5,y=r.y+r.height*.53
      await fingers('touchStart',[[x-42,y],[x+42,y]])
      await fingers('touchMove',[[x-63,y+7],[x+63,y+7]])
      await fingers('touchEnd',[])
      assert.ok((await sample()).span<before.span*.8)
      assert.ok(angle(previous.yaw,(await sample()).yaw)<.001,'a pinça mantém o azimute')
      if(name==='house'){
        const p=await page.evaluate(()=>orbitTest.project(11,.43,10.5))
        await page.touchscreen.tap(p.x,p.y)
        assert.deepEqual(await events(),['sofa'])
        await page.evaluate(()=>orbitTest.edit())
        await page.mouse.move(p.x,p.y);await page.mouse.down()
        await page.mouse.move(p.x+62,p.y+24,{steps:4});await page.mouse.up()
        const log=await events()
        assert.ok(log.some(e=>e.moving && (e.tile.col!==2 || e.tile.row!==2)))
        assert.equal(log.at(-1),'release')
        assert.ok(angle(previous.yaw,(await sample()).yaw)<.001)
        await page.getByRole('button',{name:'Girar vista à direita'}).click()
        assert.ok(Math.abs(angle(previous.yaw,(await sample()).yaw)-Math.PI/2)<.001)
      }else{
        assert.deepEqual(await events(),[],'arrastos e pinça não selecionam estabelecimentos')
        // The old picking box extends above the house roof. The street behind it is visible.
        const corner=await page.evaluate(()=>orbitTest.project(6.51,2.52,2.29))
        await page.touchscreen.tap(corner.x,corner.y)
        const afterCorner=await events()
        assert.ok(!afterCorner.includes('casa'),'a área acima do telhado não seleciona a casa')
        // Tap the water tank on top of the market at the new camera angle.
        const p=await page.evaluate(()=>orbitTest.project(15.49,2.9,14.59))
        await page.touchscreen.tap(p.x,p.y)
        assert.deepEqual(await events(),[...afterCorner,'mercado'],'o toque simples no mercado seleciona exatamente um estabelecimento')
        assert.equal(await page.locator('button[data-place="mercado"]').getAttribute('aria-pressed'),'true')
        await page.getByRole('button',{name:'Ver bairro'}).click()
        assert.ok(angle(before.yaw,(await sample()).yaw)<.001)
      }
    }else if(name==='garden'){
      await checkGardenTurns(page,canvas,touch)
      assert.deepEqual(await events(),[])
      const p=await page.evaluate(()=>orbitTest.head())
      await page.touchscreen.tap(p.x,p.y)
      assert.equal((await events()).length,1,'toque no animal')
      const ground=await page.evaluate(()=>orbitTest.project(-1,0,1))
      await page.touchscreen.tap(ground.x,ground.y)
      assert.equal((await events()).at(-1),'call')
      await page.getByRole('button',{name:'Ver de perto'}).click()
      await wait(()=>window.renderCamera.position.length()<3)
      const portrait=await sample()
      await page.mouse.move(r.x+12,r.y+16);await page.mouse.down()
      await page.mouse.move(r.x+38,r.y+23);await page.mouse.up()
      await page.waitForFunction(yaw=>Math.abs(orbitTest.sample().yaw-yaw)>.15,portrait.yaw)
      assert.deepEqual((await events()).slice(1),['call'])
      await page.evaluate(()=>orbitTest.play())
      await wait(()=>orbitTest.game && window.renderCamera.position.z>4)
      const shot=await page.evaluate(()=>orbitTest.project(.6,0,.5))
      await fingers('touchStart',[[shot.x,shot.y]])
      await fingers('touchMove',[[shot.x+12,shot.y+8]])
      assert.ok(await page.evaluate(()=>orbitTest.game.aim))
      await fingers('touchEnd',[])
      assert.notEqual(await page.evaluate(()=>orbitTest.game.phase),'ready')
      assert.equal((await events()).length,2)
    }else{
      await page.getByRole('button',{name:'Girar móvel à direita'}).click()
      assert.ok(Math.abs(angle(previous.yaw,(await sample()).yaw)-Math.PI/4)<.001)
    }
    assert.deepEqual(errors,[])
  })
})
