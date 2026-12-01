import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './disposable-api.mjs'

test('casa, objetos da escrivaninha e máquinas do fliperama em uma tela de 320 px', {timeout:180000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'casal-mapa-'))
  let api, site, browser
  t.after(async () => {
    await browser?.close()
    await site?.close()
    await api?.close()
    await rm(directory,{recursive:true,force:true,maxRetries:3})
  })
  api = await startApi(directory)
  const root = fileURLToPath(new URL('../',import.meta.url))
  site = await createServer({root,cacheDir:path.join(directory,'vite'),logLevel:'error',optimizeDeps:{entries:['index.html']},server:{
    host:'127.0.0.1',port:0,watch:null,hmr:false,proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}
  }})
  await site.listen()
  browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  const baseURL = site.resolvedUrls.local[0]
  const context = await browser.newContext({baseURL,viewport:{width:320,height:780},hasTouch:true,serviceWorkers:'block'})
  const login = await context.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
  assert.equal(login.status(),200)
  const {token} = await login.json()
  await context.addInitScript(value => localStorage.setItem('casal.token',value),token)
  const page = await context.newPage()
  const errors=[]
  page.on('pageerror',error => errors.push(error.message))
  await page.goto('/')
  await page.waitForURL('**/casa')
  await page.getByRole('link',{name:'Nossa escrivaninha'}).tap()
  async function touchObject(name,route) {
    const link = page.getByRole('link',{name,exact:true})
    const picture = page.locator('.map-illustration')
    await picture.evaluate(el => el.decode())
    await link.scrollIntoViewIfNeeded()
    // Toque no objeto ilustrado, acima da etiqueta.
    const bounds = await link.boundingBox()
    await page.touchscreen.tap(bounds.x+bounds.width/2,bounds.y+bounds.height*.45)
    await page.waitForURL(url => url.pathname === route)
  }
  for(const [name,route] of [['Álbum','/momentos'],['Agenda','/datas'],['Tarefas','/tarefas']]){
    await touchObject(name,route)
    await page.getByRole('link',{name:'Nossa escrivaninha'}).tap()
  }
  await page.goto('/jogos')
  for(const [name,route] of [['Corrida','corrida'],['Bolinha','bolinha'],['Memória','memoria'],['Batalha naval','naval'],['Cozinha','cozinha']]){
    await touchObject(name,'/jogos/'+route)
    await page.getByRole('link',{name:'Voltar ao fliperama'}).tap()
  }
  await touchObject('Sair pela porta para a cidade','/cidade')
  await page.goto('/jogos/inexistente')
  await page.getByRole('navigation',{name:'Máquinas do fliperama'}).waitFor()
  assert.equal(new URL(page.url()).pathname,'/jogos')
  assert(await page.locator('main').evaluate(el => el.scrollWidth<=el.clientWidth))
  assert.deepEqual(errors,[])
})
