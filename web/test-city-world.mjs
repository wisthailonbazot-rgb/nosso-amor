import assert from 'node:assert/strict'
import test from 'node:test'
import {existsSync} from 'node:fs'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
import {createCityPetStop} from './src/world/cityPetStop.js'
import {advanceTraffic,carOnCrosswalk} from './src/world/cityTraffic.js'
import {CITY_PLACES,cityPath,isCityWalkable} from './src/render/cityMap.js'

const web=dirname(fileURLToPath(import.meta.url))
const executablePath=[process.env.CITY_TEST_BROWSER,
  process.env.ProgramFiles && join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
  process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>p && existsSync(p))

test('As seis portas se conectam pela malha oficial e usam as travessias',()=>{
  for(const a of CITY_PLACES)for(const b of CITY_PLACES){
    const path=cityPath(a.door,b.door)
    assert.deepEqual(path[0],a.door);assert.deepEqual(path.at(-1),b.door)
    for(const [x,z] of path){
      assert.ok(isCityWalkable(x,z))
      if(x===10 || x===11)assert.ok(z===7 || z===10)
      if(z===8 || z===9)assert.ok(x===9 || x===12)
    }
  }
})
test('Trânsito segura a faixa, espera o cruzamento esvaziar e volta a acelerar',()=>{
  const car={axis:'x',lane:9.5,dir:1,max:22,position:5.8,velocity:1.62,speed:1.62}
  const walker={x:9.5,z:7.5,route:[[9,8]]}
  assert.equal(carOnCrosswalk(walker,[{...car,position:9.43}]),true)
  assert.equal(carOnCrosswalk(walker,[{...car,position:8.40}]),false)
  const other={axis:'z',lane:10.5,dir:1,max:18,position:9,velocity:0,speed:0}
  for(let i=0;i<170;i++)advanceTraffic([car],[{x:9.5,z:9.5}],.04,2)
  assert.ok(car.position+.61<=9.02+.00001)
  assert.equal(car.velocity,0)
  for(let i=0;i<50;i++)advanceTraffic([car,other],[],.04,2)
  assert.equal(car.velocity,0)
  for(let i=0;i<40;i++)advanceTraffic([car],[],.04,14)
  assert.equal(car.velocity,0)
  for(let i=0;i<75;i++)advanceTraffic([car],[],.04,2)
  assert.ok(car.position>10.9 && car.velocity>1)
})
test('Inspeção por destino usa horário do servidor e repouso por espécie',()=>{
  const sample=createCityPetStop(),now=Date.UTC(2026,10,30,15)
  const run={id:3,serverOffsetMs:800,progress:{at:'praca',at_since:new Date(now+800).toISOString()}}
  assert.equal(sample(run,now+900,'cachorro').action,'cheirar')
  for(const species of ['cachorro','gato','coelho'])assert.equal(sample(run,now+3700,species).action,'sentar')
  for(const species of ['capivara','dragao'])assert.equal(sample(run,now+3700,species).action,'deitar')
  assert.equal(sample(run,now+3700,'passaro').action,'parado')
  assert.equal(sample(run,now+900,'passaro').action,'parado')
  run.progress.at='mercado'
  assert.ok(sample(run,now+600,'gato').pitch<0)
  assert.equal(sample(run,now+2200,'gato').action,'cheirar')
  run.progress.at='petshop'
  assert.ok(sample(run,now+1800,'coelho').tilt>.18)
  run.progress.leg={to:'casa'}
  assert.deepEqual(sample(run,now+1900,'coelho'),{action:'parado',yaw:0,pitch:0,tilt:0})
  const legacy={id:4,progress:{at:'praca'}}
  assert.equal(sample(legacy,now,'gato').action,'cheirar')
  assert.equal(sample({...legacy,progress:{...legacy.progress}},now+4700,'gato').action,'sentar')
  assert.equal(sample({...legacy,progress:{at:'casa'}},now+6000,'gato').action,'parado')
  assert.equal(sample(legacy,now+8700,'gato').action,'cheirar')
})
async function openCityBrowser(t){
  const cache=await mkdtemp(join(tmpdir(),'city-world-vite-'))
  t.after(()=>rm(cache,{recursive:true,force:true,maxRetries:3,retryDelay:100}))
  const server=await createServer({root:web,cacheDir:cache,configFile:false,envDir:false,logLevel:'error',
    plugins:[react()],server:{host:'127.0.0.1',port:0,hmr:false,watch:null},optimizeDeps:{include:['react','react-dom/client','three','react-router-dom','zustand']}})
  await server.listen();t.after(()=>server.close())
  const browser=await chromium.launch({executablePath,headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:960,height:740},deviceScaleFactor:1,hasTouch:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text())})
  const base=server.resolvedUrls.local[0]+'tests/city-world.html'
  return {page,errors,base}
}

test('Bairro WebGL, entrada, passeio compartilhado e controles móveis', {skip:!executablePath && 'Defina CITY_TEST_BROWSER para executar em Chromium',timeout:210000},async t=>{
  const {page,errors,base}=await openCityBrowser(t)
  const save=async name=>{
    if(!process.env.CITY_CAPTURE)return
    await mkdir(process.env.CITY_CAPTURE,{recursive:true})
    await page.locator('canvas').first().screenshot({path:join(process.env.CITY_CAPTURE,name+'.png')})
  }
  await page.goto(base);await page.locator('canvas[data-ready]').waitFor()
  await page.waitForLoadState('networkidle');await save('bairro-dia')
  const initial=await page.evaluate(()=>cityTest.state())
  assert.ok(initial.dog && initial.partner)
  const mesh=await page.evaluate(()=>cityTest.petMeshBudget())
  assert.ok(mesh.city>0 && mesh.city<mesh.reference,'a cidade deve renderizar o nível scene do pet')
  t.diagnostic('Cachorro com coleira em cena: '+mesh.city+' triângulos de '+mesh.reference+' no modelo padrão')
  await page.evaluate(()=>cityTest.tapPlace('casa'))
  await page.waitForFunction(()=>cityTest.entered.includes('casa'))
  await page.evaluate(()=>cityTest.tapFloor(7.5,7.5))
  await page.waitForFunction(()=>Math.abs(cityTest.state().pose.z-7.5)<.05)
  const walked=await page.evaluate(()=>cityTest.state())
  assert.notDeepEqual(initial.car,walked.car)
  await page.evaluate(()=>cityTest.tapPlace('missoes'))
  await page.waitForFunction(()=>cityTest.entered.includes('missoes'),{},{timeout:15000})
  await page.setViewportSize({width:390,height:720})
  await page.evaluate(()=>cityTest.start(.28,'casa','praca',22000))
  await page.waitForTimeout(240)
  const first=await page.evaluate(()=>cityTest.state())
  const firstGait=await page.evaluate(()=>cityTest.gait())
  await save('passeio-mobile-1')
  await page.waitForTimeout(850)
  const second=await page.evaluate(()=>cityTest.state())
  await save('passeio-mobile-2')
  const secondGait=await page.evaluate(()=>cityTest.gait())
  assert.notEqual(firstGait[0],secondGait[0]);assert.notDeepEqual(firstGait[1],secondGait[1])
  assert.notDeepEqual(first.dog,second.dog);assert.notDeepEqual(first.partner,second.partner)
  assert.ok(Math.hypot(second.dog[0]-second.pose.x,second.dog[2]-second.pose.z)<1.5)
  assert.ok(first.pose.moving && second.pose.moving)
  assert.ok(await page.evaluate(()=>cityTest.meshIdentity('Pet cachorro').shadow))
  for(const place of CITY_PLACES){
    await page.evaluate(code=>cityTest.park(code),place.code)
    await page.waitForTimeout(140)
    const visible=await page.evaluate(()=>cityTest.visibility())
    assert.ok(visible.every(group=>group.some(Boolean)),place.code+' esconde o avatar ou o pet '+JSON.stringify(visible))
  }
  await page.evaluate(()=>cityTest.park('praca',.15))
  await page.waitForTimeout(240)
  await page.evaluate(()=>cityTest.closeFollow())
  await page.waitForFunction(()=>cityTest.petPose().headPitch>.29)
  const sniff=await page.evaluate(()=>cityTest.petPose())
  assert.ok(sniff.leash && sniff.separation<.012)
  await save('praca-inspecao')
  await page.evaluate(()=>cityTest.park('praca',7))
  await page.waitForFunction(()=>cityTest.petPose().spinePitch<-.20)
  const sitting=await page.evaluate(()=>cityTest.petPose())
  assert.ok(sitting.leash && sitting.separation<.012 && sitting.headPitch<sniff.headPitch)
  await page.waitForTimeout(540)
  await save('praca-repouso')
  await page.evaluate(()=>cityTest.park('mercado',.05))
  await page.waitForFunction(()=>cityTest.petPose().headPitch<-.09)
  await page.waitForTimeout(460)
  assert.ok(await page.evaluate(()=>cityTest.petHeadVisible()),'o beiral do mercado oculta o focinho')
  await save('mercado-inspecao')
  await page.evaluate(()=>cityTest.park('petshop',1.0))
  await page.waitForFunction(()=>cityTest.petPose().headTilt>.125)
  await page.waitForTimeout(420)
  await save('petshop-inspecao')
  await page.evaluate(()=>cityTest.start(.36,'petshop','mercado',10000))
  await page.waitForFunction(()=>cityTest.state().pose.moving && cityTest.petPose().spinePitch>-.18)
  assert.ok(await page.evaluate(()=>cityTest.petPose().leash && cityTest.petPose().separation<.012))
  await page.evaluate(()=>{cityTest.view('overview');cityTest.tapPlace('fliperama');cityTest.tapPlace('praca')})
  assert.deepEqual(await page.evaluate(()=>cityTest.planned),[],'aguarda a chegada antes da próxima parada')
  await page.evaluate(()=>{cityTest.park('mercado');cityTest.tapPlace('fliperama');cityTest.tapPlace('praca')})
  assert.deepEqual(await page.evaluate(()=>cityTest.planned),['fliperama','praca'])
  assert.deepEqual(await page.evaluate(()=>cityTest.entered),['casa','missoes'])
  assert.deepEqual(await page.evaluate(()=>cityTest.failures),[])
  t.diagnostic('Passagem principal em close: '+second.calls+' chamadas, '+second.triangles+' triângulos')
  await page.evaluate(()=>cityTest.reset())
  await page.goto(base+'?react');await page.locator('canvas[data-ready]').waitFor()
  const restored=await page.evaluate(()=>cityTest.position('Avatar'))
  assert.ok(Math.abs(restored[0]-9.5)<.01 && Math.abs(restored[2]-5.5)<.01,'restaura a célula livre da Central depois do passeio')
  await page.evaluate(()=>cityTest.pet(null))
  await page.waitForFunction(()=>!cityTest.position('Pet cachorro'))
  await page.getByRole('button',{name:'Seguir personagem'}).click()
  const span=await page.evaluate(()=>cityTest.span())
  await page.getByRole('button',{name:'Aproximar bairro'}).click()
  assert.ok(await page.evaluate(()=>cityTest.span())<span)
  await page.getByRole('button',{name:'Afastar bairro'}).click()
  const cdp=await page.context().newCDPSession(page)
  const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))})
  await touch('touchStart',[[122,155],[232,155]])
  await touch('touchMove',[[83,155],[271,155]])
  await touch('touchEnd',[])
  assert.ok(await page.evaluate(()=>cityTest.span())<span*.85,'a pinça aproxima o mapa')
  assert.deepEqual(await page.evaluate(()=>cityTest.entered),[])
  await page.getByRole('button',{name:'Ver bairro'}).click()
  await page.waitForLoadState('networkidle');await save('bairro-mobile')
  const tapPlace=async code=>{
    const point=await page.evaluate(code=>cityTest.screenPlace(code),code)
    await page.touchscreen.tap(point.x,point.y)
  }
  for(const code of ['casa','petshop','mercado','praca','fliperama','missoes']){
    // No pet selected; the ordinary map still walks to all six entrances.
    await tapPlace(code)
    await page.waitForFunction(code=>cityTest.entered.includes(code),code,{timeout:18000})
  }
  assert.equal(await page.evaluate(()=>cityTest.entered.length),6)
  const locator=page.getByRole('combobox',{name:'Localizar lugar no bairro'})
  const longPress=await page.evaluate(()=>cityTest.screenPlace('fliperama'))
  await touch('touchStart',[[longPress.x,longPress.y]])
  await page.waitForTimeout(590);await touch('touchEnd',[])
  assert.match(await page.getByRole('status').innerText(),/Fliperama/)
  assert.equal(await page.evaluate(()=>cityTest.entered.length),6)
  await locator.selectOption('fliperama')
  assert.match(await page.getByRole('status').innerText(),/Fliperama/)
  await save('fachada-fliperama')
  await page.getByRole('button',{name:'Ver bairro'}).click()
  await page.evaluate(()=>cityTest.start(.49))
  await page.getByRole('button',{name:'Seguir passeio',pressed:true}).waitFor()
  await page.getByRole('button',{name:'Ver bairro'}).click()
  await page.evaluate(()=>cityTest.park('casa'))
  for(const place of CITY_PLACES)await tapPlace(place.code)
  assert.deepEqual(await page.evaluate(()=>cityTest.planned),CITY_PLACES.filter(p=>p.code!=='casa').map(p=>p.code))
  await page.evaluate(()=>cityTest.stop())
  await page.waitForFunction(()=>Math.abs(cityTest.position('Avatar')[0]-9.5)<.005)
  assert.deepEqual(await page.evaluate(()=>cityTest.failures),[])
  await page.locator('canvas').evaluate(canvas=>canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await page.waitForFunction(()=>cityTest.failures.length===1)
  await page.evaluate(()=>cityTest.reset())
  // Exercise the real store's WS event -> useCityWalk refresh -> CityWorldView
  // with an isolated HTTP/WS fixture, including replacing a live skinned rig.
  let pet={id:21,name:'Amora',species:'cachorro'},socket
  await page.route('**/api/pet/walk',route=>route.fulfill({json:{pet,active:null,album:[],server_now:new Date().toISOString()}}))
  await page.route('**/api/avatar',route=>route.fulfill({json:{config:{},partner:null}}))
  await page.routeWebSocket('**/ws**',route=>{socket=route})
  await page.goto(base+'?ws');await page.locator('canvas[data-ready]').waitFor()
  await page.waitForFunction(()=>cityTest.meshIdentity('Pet cachorro').uuid)
  const dog=await page.evaluate(()=>cityTest.meshIdentity('Pet cachorro').uuid)
  assert.ok(socket,'socket da store conectado')
  pet={id:22,name:'Luna',species:'coelho',colors:['#c7ae93','#ece4d3','#715a49','#f5ede3']}
  socket.send(JSON.stringify({event:'pet',data:pet}))
  await page.waitForFunction(()=>cityTest.meshIdentity('Pet coelho').uuid && !cityTest.position('Pet cachorro'))
  assert.notEqual(await page.evaluate(()=>cityTest.meshIdentity('Pet coelho').uuid),dog)
  assert.ok(await page.getByRole('heading',{name:'Passeio com Luna'}).isVisible())
  await page.evaluate(()=>cityTest.reset())
  assert.deepEqual(errors.filter(e=>!e.includes('favicon') && !e.includes('404 (Not Found)')),[])
})

test('Mapas, serviços, compra em quantidade e retorno ao mesmo local', {skip:!executablePath,timeout:120000},async t=>{
  const {page,errors,base}=await openCityBrowser(t)
  await page.setViewportSize({width:390,height:720})
  const pet={id:1,name:'Luna',species:'coelho'}
  let active=null
  await page.route('**/api/pet/walk',r=>r.fulfill({json:{pet,active,album:[],server_now:new Date().toISOString()}}))
  await page.route('**/api/pet/walk/start',r=>{
    active={id:7,kind:'walk',revision:1,status:'active',pet_id:pet.id,progress:{at:'casa',visits:[]}}
    return r.fulfill({json:active})
  })
  await page.route('**/api/pet/walk/7/go',r=>{
    assert.equal(r.request().postDataJSON().place,'praca')
    active={...active,revision:2,progress:{at:'praca',visits:['praca']}}
    return r.fulfill({json:active})
  })
  await page.route('**/api/avatar',r=>r.fulfill({json:{config:{},partner:null}}))
  await page.routeWebSocket('**/ws**',()=>{})
  await page.goto(base+'?ws')
  await page.locator('canvas[data-ready]').waitFor()
  const capture=async name=>{
    if(!process.env.CITY_CAPTURE)return
    await mkdir(process.env.CITY_CAPTURE,{recursive:true})
    await page.screenshot({path:join(process.env.CITY_CAPTURE,name+'.png')})
  }
  let owned=0,order
  const stock=()=>({balance:100-owned*8,categories:[
    {code:'avatar',label:'Roupas',groups:[]},{code:'house',label:'Casa',groups:[]},
    {code:'pet',label:'Bichinho',groups:[{code:'comida',items:[{code:'pet_racao',category:'pet',name:'Ração',
      subcategory:'comida',metadata:{},price:8,repeatable:true,owned}]}]}]})
  await page.route('**/api/shop',r=>r.fulfill({json:stock()}))
  await page.route('**/api/pet',r=>r.fulfill({json:{pets:[pet],max_pets:3}}))
  await page.route('**/api/shop/buy',r=>{
    order=r.request().postDataJSON();owned+=order.quantity
    return r.fulfill({json:{balance:stock().balance}})
  })
  async function checkCityReturn(code,flat) {
    await page.waitForURL('**/cidade')
    const map=page.locator(flat?'.city-map':'.city-world')
    await map.locator('button[data-place="'+code+'"][aria-pressed="true"]').waitFor({timeout:5000})
  }
  async function returnBothWays(code,flat) {
    const shopURL=page.url()
    await page.goBack()
    await checkCityReturn(code,flat)
    await page.goForward()
    await page.waitForURL(shopURL)
    await page.getByRole('link',{name:'Voltar à cidade'}).click()
    await checkCityReturn(code,flat)
  }
  const cityDepth=await page.evaluate(()=>history.length)
  // Select the actual building, then use its service. Dragging still orbits.
  await page.getByRole('button',{name:'Fliperama',exact:true}).press('Space')
  assert.equal(await page.getByRole('link',{name:'Escolher um jogo'}).getAttribute('href'),'/jogos')
  const market=await page.evaluate(()=>cityTest.screenPlace('mercado'))
  await page.touchscreen.tap(market.x,market.y)
  await page.getByRole('link',{name:'Comprar móveis'}).waitFor()
  assert.ok((await page.getByRole('link',{name:'Comprar roupas'}).getAttribute('href')).endsWith('/loja?tab=avatar'))
  await capture('mapa-3d-mercado')
  assert.equal(await page.evaluate(()=>history.length),cityDepth)
  await page.getByRole('link',{name:'Comprar móveis'}).click()
  await page.getByRole('button',{name:'Casa',pressed:true}).waitFor()
  await returnBothWays('mercado',false)
  const drawing=await page.locator('.city-world-drawing').boundingBox()
  await page.mouse.move(drawing.x+10,drawing.y+20)
  await page.mouse.down();await page.mouse.move(drawing.x+75,drawing.y+35,{steps:4});await page.mouse.up()
  assert.equal(await page.locator('.city-world').getAttribute('data-view'),'free-overview')
  await page.getByRole('button',{name:'Ver mapa fixo'}).click()
  // A roof pixel above the house footprint (independent of its pin).
  const roof=await page.locator('.city-map canvas').last().boundingBox()
  await page.touchscreen.tap(roof.x+roof.width*335/848,roof.y+roof.height*174/590)
  await page.getByRole('link',{name:'Entrar em casa'}).waitFor()
  const pin=page.getByRole('button',{name:'Pet shop',exact:true})
  await pin.focus();await page.keyboard.press('Enter')
  const shop=page.getByRole('link',{name:'Comprar para o pet'})
  assert.equal(await shop.evaluate(el=>el===document.activeElement),true)
  assert.equal(await page.getByRole('link',{name:'Cuidar do bichinho'}).getAttribute('href'),'/pet')
  await capture('mapa-2d-petshop')
  await shop.press('Enter')
  await page.getByRole('button',{name:'Bichinho',pressed:true}).waitFor()
  await page.getByRole('combobox',{name:'Quantidade de Ração'}).selectOption('2')
  await page.getByRole('button',{name:/Comprar 2/}).click()
  await page.getByText('no inventário: 2').waitFor()
  assert.equal(order.code,'pet_racao');assert.equal(order.quantity,2);assert.ok(order.request_id)
  assert.equal(await page.locator('.shop-wallet').innerText(),'84')
  await capture('loja-petshop')
  await page.getByRole('button',{name:'Roupas'}).click()
  await returnBothWays('petshop',true)
  await page.getByRole('link',{name:'Comprar para o pet'}).waitFor()
  await page.getByRole('button',{name:'Sair para passear'}).click()
  await page.waitForFunction(()=>document.querySelector('[data-place="casa"]').disabled)
  assert.equal(await page.getByRole('link',{name:'Comprar para o pet'}).count(),0)
  await page.getByRole('button',{name:'Praça do casal'}).press('Space')
  await page.getByRole('button',{name:'Voltar para casa'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Praça do casal'}).isDisabled(),true)
  await page.getByRole('button',{name:'Explorar o bairro'}).click()
  const canvas3D=page.locator('canvas[data-ready]')
  await canvas3D.waitFor()
  await canvas3D.evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
  await page.locator('.city-map').waitFor()
  assert.ok(await page.getByRole('button',{name:'Voltar para casa'}).isVisible())
  await page.evaluate(()=>cityTest.reset())
  assert.deepEqual(errors.filter(e=>!e.includes('favicon') && !e.includes('404 (Not Found)')),[])
})
