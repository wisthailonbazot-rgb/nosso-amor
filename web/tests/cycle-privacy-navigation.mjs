import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { startApi } from './disposable-api.mjs'

test('atalhos do ciclo respeitam a titular e acompanham a privacidade ao vivo e após reconectar', async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'casal-ciclo-atalhos-'))
  let api, site, browser
  t.after(async () => {
    await browser?.close()
    await site?.close()
    await api?.close()
    await rm(directory,{recursive:true,force:true,maxRetries:3})
  })
  api = await startApi(directory,{cycleOwner:'ela'})
  site = await createServer({root:fileURLToPath(new URL('../',import.meta.url)),
    cacheDir:path.join(directory,'vite'),logLevel:'error',optimizeDeps:{entries:['index.html']},
    server:{host:'127.0.0.1',port:0,hmr:false,watch:null,proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
  await site.listen()
  const baseURL = site.resolvedUrls.local[0]
  browser = await chromium.launch({channel:'chrome'})
  async function enter(slug,route) {
    const ctx = await browser.newContext({baseURL,serviceWorkers:'block',viewport:{width:390,height:844}})
    const login = await ctx.request.post('/api/auth/login',{data:{slug,password:'teste-'+slug}})
    assert.equal(login.status(),200)
    const {token} = await login.json()
    await ctx.addInitScript(value => { if(location.protocol==='http:')localStorage.setItem('casal.token',value) },token)
    const page = await ctx.newPage()
    await page.goto(route)
    await page.waitForFunction(async ()=>(await import('/src/store.js')).useStore.getState().connection==='online')
    return {page,ctx,token}
  }
  const owner = await enter('ela','/mais')
  const partner = await enter('ele','/nos')
  const ownerLink = owner.page.locator('a[href="/ciclo"]')
  const partnerLink = partner.page.locator('a[href="/ciclo"]')
  async function share(value) {
    const reply = await owner.ctx.request.put('/api/cycle/privacy',{headers:{Authorization:'Bearer '+owner.token},data:{share:value}})
    assert.equal(reply.status(),200)
  }
  await ownerLink.waitFor()
  await partnerLink.waitFor()
  // Retenha uma resposta /me que ainda dizia "resumo" enquanto a titular revoga.
  let release, arrived
  const blocked = new Promise(resolve=>{release=resolve})
  const pending = new Promise(resolve=>{arrived=resolve})
  await partner.page.route('**/api/me',async route=>{
    const response=await route.fetch()
    arrived()
    await blocked
    await route.fulfill({response})
  },{times:1})
  const reading=partner.page.evaluate(async ()=>(await import('/src/store.js')).useStore.getState().refreshMe())
  try {
    await pending
    await share('nada')
    await partnerLink.waitFor({state:'hidden'})
  } finally { release() }
  await reading
  assert.equal(await partnerLink.count(),0)
  assert.equal(await partner.page.evaluate(()=>JSON.parse(localStorage.getItem('casal.me.v1')).cycle_privacy.share),'nada')
  assert(await ownerLink.isVisible())
  await partner.page.goto('/mais')
  await partner.page.getByRole('heading',{name:'Índice do bairro'}).waitFor()
  assert.equal(await partnerLink.count(),0)
  await partner.page.waitForFunction(async ()=>(await import('/src/store.js')).useStore.getState().connection==='online')
  await partner.page.evaluate(async ()=>(await import('/src/store.js')).useStore.getState().disconnect())
  await share('completo')
  await partner.page.evaluate(async ()=>(await import('/src/store.js')).useStore.getState().connect())
  await partnerLink.waitFor()
  assert.equal(await partner.page.evaluate(()=>JSON.parse(localStorage.getItem('casal.me.v1')).cycle_privacy.share),'completo')
})
