import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {startApi} from './disposable-api.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
// Mount only the house. The host owns the destination screens and both entry routes.
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<div id="root"></div><script type="module">
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter, Routes, Route} from 'react-router-dom'
import House from '/src/screens/House.jsx'
import '/src/styles.css'
const h=React.createElement
createRoot(document.querySelector('#root')).render(h(BrowserRouter,null,h(Routes,null,
 ...['/','/casa'].map(path=>h(Route,{key:path,path,element:h(House)})),
 h(Route,{path:'*',element:h('p',null,'Destino')})
)))
</script>`

test('Rua só aparece sobre o asfalto visível, mesmo na borda com a travessia fora da tela',async()=>{
  const {streetAnchor}=await import('../src/world/lotInteractions.js')
  const project=(x,z)=>({x:x*20,y:z*20-300})
  const plan={cols:32,rows:32},crossing=project(7.6,30)
  const view={left:300,right:664,top:0,bottom:268}
  const camera={left:300,right:476,top:215,bottom:268}
  const mark=streetAnchor(plan,project,crossing,view,[camera])
  assert.ok(mark.x>camera.right && mark.x<640 && mark.y>=260 && mark.y<=268)
  assert.equal(streetAnchor(plan,project,crossing,{...view,bottom:250},[]),null)
})

test('mapa da casa com dois moradores, API real e planta preservada', {timeout:240000}, async t=>{
  const temp=await mkdtemp(path.join(tmpdir(),'house-map-'))
  const api=await startApi(temp)
  let vite,browser
  try {
    vite=await createServer({root,logLevel:'error',cacheDir:path.join(temp,'node_modules','.vite'),server:{
      host:'127.0.0.1',port:0,proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}},
    }})
    await vite.listen()
    const base='http://127.0.0.1:'+vite.httpServer.address().port
    const document=await vite.transformIndexHtml('/house-map-fixture.html',html)
    browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
    const context=await browser.newContext({baseURL:base,viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'})
    const apiCall=async (method,url,data)=>{
      const res=await context.request.fetch(url,{method,data,headers})
      assert.ok(res.ok(),await res.text())
      return res.json()
    }
    const login=await context.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
    const {token}=await login.json(), headers={Authorization:'Bearer '+token}
    await context.addInitScript(token=>localStorage.setItem('casal.token',token),token)
    const page=await context.newPage()
    await t.test('casa sem moradores leva à adoção no cenário em 3D e 2D',async()=>{
      for(const mode of ['3D','2D']){
        await page.goto('/casa')
        await page.locator('.world-drawing canvas[data-ready]').waitFor()
        if(mode==='2D')await page.getByRole('button',{name:'Ver planta',exact:true}).tap()
        const adopt=page.locator('[data-lot-target="adopt"]')
        assert.equal(await adopt.count(),1)
        await adopt.tap()
        await page.getByRole('heading',{name:'Quem vai morar com vocês?'}).waitFor()
        assert.equal(new URL(page.url()).pathname,'/pet')
      }
    })
    const {pet:cat}=await apiCall('POST','/api/pet/choose',{species:'gato',name:'Bento'})
    await apiCall('POST','/api/shop/buy',{code:'pet_especie_coelho',quantity:1})
    await apiCall('POST','/api/shop/buy',{code:'pet_petisco',quantity:2})
    const {pet:rabbit}=await apiCall('POST','/api/pet/adopt',{species:'coelho',name:'Amora'})
    await page.route(url=>['/','/casa','/nos','/pet','/cidade'].includes(url.pathname),
      route=>route.fulfill({body:document,contentType:'text/html'}))
    page.setDefaultTimeout(30000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const button=name=>page.getByRole('button',{name,exact:true})
    const pin=key=>page.locator('[data-lot-target="'+key+'"]')
    const layout=async()=> (await apiCall('GET','/api/house')).rooms.map(({code,items,revision,tiles,partitions})=>
      ({code,items,revision,tiles,partitions}))
    const before=await layout()
    await t.test('um morador se desloca na projeção com a câmera parada em 3D e 2D',async()=>{
      await page.goto('/casa')
      await page.locator('.world-drawing canvas[data-ready]').waitFor()
      for(const mode of ['3D','2D']){
        if(mode==='2D')await button('Ver planta').click()
        await page.locator('.house-map-stage').scrollIntoViewIfNeeded()
        await pin('pet-'+cat.id).waitFor()
        await page.waitForFunction(()=>{
          const pin=document.querySelector('.resident[data-positioned]')
          if(!pin)return false
          const leader=pin.firstElementChild, rotation=new DOMMatrix(leader.style.transform)
          const width=parseFloat(leader.style.width)
          const offset=new DOMMatrix(pin.style.transform)
          const x=offset.e+pin.offsetWidth/2+width*rotation.a
          const y=offset.f+pin.offsetHeight/2+width*rotation.b
          if(!pin.dataset.startPoint)pin.dataset.startPoint=JSON.stringify([x,y])
          const [left,top]=JSON.parse(pin.dataset.startPoint)
          return Math.hypot(x-left,y-top)>3
        })
      }
      assert.deepEqual(await layout(),before)
    })
    await t.test('planta 2D suspende a pintura fora da tela e retoma ao voltar',async()=>{
      await page.goto('/casa')
      await button('Ver planta').click()
      const canvas=page.locator('.lot-canvas')
      await canvas.scrollIntoViewIfNeeded()
      await canvas.evaluate(el=>{
        const context=el.getContext('2d'),draw=context.drawImage
        window.floorPaints=0
        context.drawImage=function(image,...args){
          if(image.width===el.width && image.height===el.height)window.floorPaints++
          return draw.call(this,image,...args)
        }
        document.body.style.paddingBottom='200vh'
      })
      await page.waitForFunction(()=>window.floorPaints>=2)
      await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight))
      await page.waitForFunction(()=>document.querySelector('.lot-holder').getBoundingClientRect().bottom<0)
      // Allow delivery of the intersection callback before sampling paints.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
      const stopped=await page.evaluate(()=>window.floorPaints)
      await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,250)))
      assert.equal(await page.evaluate(()=>window.floorPaints),stopped)
      await page.locator('.lot-holder').scrollIntoViewIfNeeded()
      await page.waitForFunction(n=>window.floorPaints>=n+2,stopped)
      assert.deepEqual(await layout(),before)
    })
    const sala=(await apiCall('GET','/api/house')).rooms.find(r=>r.code==='sala')
    async function tapGround(mode,x,z,overview=false,height=0) {
      const drawing=page.locator(mode==='2D' ? '.lot-canvas' : '.world-drawing canvas')
      await page.locator(mode==='2D'?'.lot-holder':'.world-drawing').scrollIntoViewIfNeeded()
      const point=await drawing.evaluate(async(el,{x,z,mode,overview,height,sala})=>{
        const rect=el.getBoundingClientRect()
        const plan={cols:32,rows:32}
        if(mode==='2D') {
          const {project}=await import('/src/render/iso.js')
          const {lotMetrics}=await import('/src/render/houseLotRender.js')
          const {origin}=lotMetrics(plan)
          const [px,py]=project(x,z,0,origin)
          return [rect.left+rect.width*px/el.width,rect.top+rect.height*py/el.height]
        }
        const {createLotCamera}=await import('/src/world/lotCamera.js')
        const view=createLotCamera()
        view.resize(rect.width,rect.height)
        view.frame(overview ? null : sala,plan)
        const ndc=view.camera.position.clone().set(x,height,z).project(view.camera)
        return [rect.left+(1+ndc.x)*rect.width/2,rect.top+(1-ndc.y)*rect.height/2]
      },{x,z,mode,overview,height,sala})
      await page.touchscreen.tap(...point)
    }
    await t.test('toque nativo na etiqueta ou no corpo não aciona o botão revelado sob o dedo',async()=>{
      for(const mode of ['3D','2D'])for(const origin of ['etiqueta','corpo']){
        await page.goto('/casa')
        await page.locator('.world-drawing canvas[data-ready]').waitFor()
        if(mode==='2D')await button('Ver planta').tap()
        const target=pin('pet-'+rabbit.id)
        await target.waitFor()
        await page.locator(mode==='2D'?'.lot-holder':'.world-drawing').scrollIntoViewIfNeeded()
        // Keep the real garden action precisely under the first native touch.
        await page.addStyleTag({content:`
          .house-map-care .house-map-buttons[role=group] button:last-child {
            position:fixed; z-index:99; left:var(--test-finger-x); top:var(--test-finger-y);
            transform:translate(-50%,-50%);
          }
          .house-map-actions .house-map-care { overflow:visible; }
        `})
        await page.evaluate(()=>{
          window.petPosts=[]
          window.touchTimes=[]
          window.addEventListener('pointerdown',e=>{
            window.touchTimes.push(e.timeStamp)
            if(window.touchTimes.length!==2)return
            const {x,y,origin}=window.firstTouch
            const button=document.elementFromPoint(x,y)?.closest('button')
            window.beforeSecondTap={origin,underFinger:button?.textContent,enabled:button && !button.disabled,
              posts:window.petPosts.slice(),path:location.pathname,click:window.compatTarget}
          },true)
          window.addEventListener('click',e=>{
            window.compatTarget=e.target.closest('button')?.textContent || e.target.tagName
          },{capture:true,once:true})
          const fetch=window.fetch
          window.fetch=function(url,init){
            if(init?.method==='POST')window.petPosts.push(new URL(url,location.href).pathname)
            return fetch.apply(this,arguments)
          }
          document.addEventListener('pointerdown',e=>{
            window.firstTouch={x:e.clientX,y:e.clientY,origin:e.target.closest('[data-lot-target]')?.dataset.lotTarget || e.target.tagName}
            document.documentElement.style.setProperty('--test-finger-x',e.clientX+'px')
            document.documentElement.style.setProperty('--test-finger-y',e.clientY+'px')
          },{capture:true,once:true})
        })
        const point=await target.evaluate((pin,origin)=>{
          const r=pin.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2
          if(origin==='etiqueta')return [x,y]
          const line=getComputedStyle(pin.querySelector('.house-map-leader'))
          const m=new DOMMatrix(line.transform),length=parseFloat(line.width)
          return [x+m.a*length,y+m.b*length+12]
        },origin)
        await page.touchscreen.tap(...point)
        // Read the panel state at the second native pointerdown. Driver queries
        // between taps would add their own latency to the interval being tested.
        await page.touchscreen.tap(...point)
        const state=await page.evaluate(()=>window.beforeSecondTap)
        assert.equal(state.origin,origin==='etiqueta'?'pet-'+rabbit.id:'CANVAS',mode+' '+origin)
        assert.deepEqual([state.underFinger,state.enabled,state.posts,state.path],['Ir ao jardim com Amora',true,[],'/casa'],mode+' '+origin)
        assert.equal(state.click,'Ir ao jardim com Amora',mode+' '+origin+' · destino do clique de compatibilidade')
        await page.waitForURL('**/pet')
        assert.deepEqual(await page.evaluate(()=>window.petPosts),['/api/pet/'+rabbit.id+'/select'])
        const gap=await page.evaluate(()=>window.touchTimes[1]-window.touchTimes[0])
        assert.ok(gap<700,mode+' '+origin+' · intervalo entre os dois toques: '+gap+' ms')
      }
    })
    for(const [mode,entry,pet] of [['3D','/',cat],['2D','/casa',rabbit]])await t.test(mode,async()=>{
      const other=pet.id===cat.id ? rabbit : cat
      await apiCall('POST','/api/pet/'+other.id+'/select')
      async function open() {
        await page.goto(entry,{waitUntil:'commit'})
        await page.locator('.world-drawing canvas[data-ready]').waitFor({timeout:90000})
        if(mode==='2D')await button('Ver planta').click()
        await pin('desk').waitFor()
        assert.equal(await pin('adopt').count(),0)
      }
      await open()
      assert.equal(await page.getByRole('group',{name:'Cômodos'}).count(),0)
      assert.equal(await page.getByRole('region',{name:'Rotinas do bichinho'}).count(),0)
      assert.equal(await page.getByText(/10 × 8 quadrados/).count(),0)
      const stage=page.locator('.house-map-stage')
      await stage.scrollIntoViewIfNeeded()
      await page.waitForFunction(mode=>{
        const surface=document.querySelector(mode==='3D'?'.world-drawing':'.lot-holder').getBoundingClientRect()
        const camera=document.querySelector('.world-lens')?.getBoundingClientRect()
        const pins=[...document.querySelectorAll('[data-positioned]')]
        const residents=pins.filter(p=>p.classList.contains('resident'))
        if(residents.length!==2 || (mode==='3D' && !pins.some(p=>p.dataset.lotTarget==='street')))return false
        const rects=pins.map(p=>p.getBoundingClientRect())
        const clear=(a,b)=>a.right+3<=b.left || b.right+3<=a.left || a.bottom+3<=b.top || b.bottom+3<=a.top
        if(!rects.every((a,i)=>a.left>=surface.left && a.right<=surface.right+1 && a.top>=surface.top &&
          a.bottom<=surface.bottom+1 && (!camera || clear(a,camera)) && rects.slice(i+1).every(b=>clear(a,b))))return false
        const anchors=residents.map(pin=>{
          const line=pin.querySelector('.house-map-leader'),rect=pin.getBoundingClientRect(),style=getComputedStyle(line)
          const rotation=new DOMMatrix(style.transform),length=parseFloat(style.width)
          return {x:rect.left+rect.width/2+rotation.a*length,y:rect.top+rect.height/2+rotation.b*length}
        })
        return Math.hypot(anchors[0].x-anchors[1].x,anchors[0].y-anchors[1].y)<65 &&
          anchors.every(p=>rects.every(r=>clear(r,{left:p.x-3,right:p.x+3,top:p.y-3,bottom:p.y+3})))
      },mode,{timeout:10000})
      if(process.env.HOUSE_MAP_PROOF_DIR)await page.screenshot({path:path.join(process.env.HOUSE_MAP_PROOF_DIR,'casa-'+mode+'.png')})
      const desk=pin('desk')
      await desk.scrollIntoViewIfNeeded()
      const box=await desk.boundingBox(), x=box.x+box.width/2,y=box.y+box.height*.7
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+36,y+8,{steps:4})
      await page.mouse.move(x,y,{steps:4})
      await page.mouse.up()
      assert.equal(new URL(page.url()).pathname,entry)
      if(mode==='3D')await button('Sala').first().click()
      const touch=await context.newCDPSession(page)
      try {
        for(const cancel of [false,true]) {
          const a={id:1,x,y},b={id:2,x:x+30,y:y+20}
          await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[a]})
          if(!cancel)await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[a,b]})
          await touch.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
          assert.equal(new URL(page.url()).pathname,entry)
        }
      } finally {await touch.detach()}
      await desk.tap()
      await page.waitForURL('**/nos')
      await open()
      const target=pin('pet-'+pet.id)
      await target.tap()
      const care=page.getByRole('group',{name:'Cuidados de '+pet.name})
      await care.waitFor()
      const cuddle=care.getByRole('button',{name:'Fazer carinho'})
      const careRequests=[]
      const record=r=>{
        if(r.request().method()==='POST')careRequests.push([new URL(r.url()).pathname,r.status()])
      }
      page.on('response',record)
      try {
        const [posted]=await Promise.all([
          page.waitForResponse(r=>r.url().endsWith('/cuddle?pet_id='+pet.id)),
          cuddle.tap(),
        ])
        assert.equal(posted.status(),200)
      } catch(error) {
        throw Error(error.message+' · '+JSON.stringify(careRequests)+' · '+await page.locator('.house-map-care').allTextContents())
      } finally {page.off('response',record)}
      await page.getByText(pet.name+' recebeu carinho.').waitFor()
      assert.equal((await apiCall('GET','/api/pet')).pet.id,pet.id)
      const stock=async()=> (await apiCall('GET','/api/pet/items')).items.find(i=>i.code==='pet_petisco').quantity
      const previousStock=await stock()
      const feed=page.waitForResponse(r=>r.url().endsWith('/feed?pet_id='+pet.id))
      await button('Oferecer petisco').click()
      assert.equal((await feed).status(),200)
      await page.getByText(pet.name+' comeu petisco.').waitFor()
      assert.equal(await stock(),previousStock-1)
      const repeat=page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/cuddle?pet_id='+pet.id))
      await cuddle.click()
      const repeated=await repeat
      assert.equal(repeated.status(),200)
      assert.equal((await repeated.json()).coins,0)
      await page.getByText(pet.name+' recebeu carinho.').waitFor()
      await button('Fechar cuidados').press('Escape')
      await care.waitFor({state:'hidden'})
      await button('Ver lote').click()
      const otherPin=pin('pet-'+other.id)
      await otherPin.waitFor({state:'visible'})
      await otherPin.press('Enter')
      await button('Ir ao jardim com '+other.name).click()
      await page.waitForURL('**/pet')
      assert.equal((await apiCall('GET','/api/pet')).pet.id,other.id)
      await open()
      await button('Reformar').click()
      await page.getByText(/10 × 8 quadrados/).waitFor()
      assert.equal(await page.locator('[data-lot-target]').count(),0)
      await button('Cancelar').click()
      await button('Ver lote').click()
      if(mode==='2D')await pin('street').tap()
      else await tapGround(mode,22.5,30.5,true)
      await page.waitForURL('**/cidade')
      assert.deepEqual(await layout(),before)
    })
    await t.test('o computador colocado na sala abre a conversa nos dois mapas',async()=>{
      await apiCall('POST','/api/shop/buy',{code:'house_computador',quantity:1})
      await apiCall('PUT','/api/house/room/sala/layout',{
        revision:sala.revision,items:[{code:'house_computador',col:6,row:4,dir:0}],
      })
      const furnished=await layout()
      for(const mode of ['3D','2D']){
        await page.goto('/casa')
        await page.locator('.world-drawing canvas[data-ready]').waitFor()
        if(mode==='2D')await button('Ver planta').click()
        await tapGround(mode,sala.x+6.5,sala.y+4.5,false,.35)
        await page.waitForURL('**/chat')
      }
      assert.deepEqual(await layout(),furnished)
    })
    await t.test('atalhos e rotina no móvel com o painel de visita recolhido',async()=>{
      // Give the furniture its own hit area; pet tags have priority over a tile.
      for(const pet of [cat,rabbit]){
        await apiCall('POST','/api/pet/'+pet.id+'/select')
        await apiCall('POST','/api/pet/move?pet_id='+pet.id,{room_code:'quintal'})
      }
      const furniture=[
        {code:'house_fogao',col:1,row:6,dir:0},
        {code:'house_armario',col:5,row:1,dir:0},
        {code:'house_espelho',col:8,row:2,dir:0},
        {code:'house_caminha_pet',col:5,row:5,dir:0},
      ]
      for(const {code} of furniture)await apiCall('POST','/api/shop/buy',{code,quantity:1})
      const current=(await layout()).find(r=>r.code==='sala')
      await apiCall('PUT','/api/house/room/sala/layout',{revision:current.revision,items:furniture})
      const furnished=await layout()
      for(const [index,route] of ['/jogos/cozinha','/perfil/avatar','/perfil/avatar',null].entries()){
        if(!route){
          await apiCall('POST','/api/pet/'+cat.id+'/select')
          await apiCall('POST','/api/pet/move?pet_id='+cat.id,{room_code:'sala'})
        }
        await page.goto('/casa')
        await button('Ver planta').click()
        await page.locator('.lot-canvas').waitFor()
        const {col,row}=furniture[index]
        await tapGround('2D',sala.x+col+.5,sala.y+row+.5)
        if(route)await page.waitForURL('**'+route)
      }
      const routine=page.getByRole('region',{name:'Rotinas do bichinho'})
      await routine.getByRole('heading',{name:'Descansar juntos'}).waitFor()
      await routine.getByRole('button',{name:/Começar com/}).click()
      await routine.getByRole('button',{name:'Concluir atividade'}).waitFor()
      await page.getByText('Rotinas de Sala',{exact:true}).click()
      assert.equal(await routine.count(),0)
      await page.getByText('Rotinas ativas',{exact:true}).waitFor()
      assert.match(await page.locator('.house-active-routines').innerText(),/(Bento|Amora) · Descanso · Sala/)
      await page.getByText('Rotinas de Sala',{exact:true}).press('Enter')
      await routine.getByRole('button',{name:'Encerrar sem bônus'}).click()
      await page.locator('.house-active-routines').waitFor({state:'detached'})
      assert.deepEqual(await layout(),furnished)
    })
    assert.deepEqual(errors,[])
  } finally {
    await browser?.close()
    await vite?.close()
    await api.close()
    await rm(temp,{recursive:true,force:true,maxRetries:8,retryDelay:125})
  }
})
