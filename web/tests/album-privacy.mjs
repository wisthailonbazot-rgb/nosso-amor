import assert from 'node:assert/strict'
import {before,after,test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {chromium} from 'playwright'
import {startApi,python} from './disposable-api.mjs'
import {albumServer} from './album-server.mjs'

const base='/api/couple/album',legacy=randomUUID()
const tokens={},cleanup=[]
let temp,backend,browser,url
before(async()=>{
  temp=await mkdtemp(join(tmpdir(),'album-privacy-'))
  // Exercise the real migration of an anonymous historical page on first boot.
  execFileSync(python,['-c',`
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("""CREATE TABLE album_pages (id INTEGER PRIMARY KEY, page_key TEXT UNIQUE,
      revision INTEGER, last_change TEXT, title TEXT, body TEXT, day DATE, photos JSON, strokes JSON)""")
    db.execute("INSERT INTO album_pages VALUES(1,?,1,?,'Antiga fictícia','Memória antiga','2026-01-01','[]','[]')",sys.argv[2:])
`,join(temp,'test.db'),legacy,randomUUID()],{windowsHide:true})
  backend=await startApi(temp)
  url=await albumServer({after:fn=>cleanup.push(fn)},backend.api)
  for(const slug of ['ela','ele']){
    const r=await fetch(backend.api+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({slug,password:'teste-'+slug})})
    assert.equal(r.status,200)
    tokens[slug]=(await r.json()).token
  }
  browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{})
})
after(async()=>{
  await browser?.close()
  for(const fn of cleanup)await fn()
  await backend?.close()
  if(temp)await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:100})
})
async function request(slug,path='',options={}){
  return fetch(backend.api+base+path,{...options,headers:{'Content-Type':'application/json',
    Authorization:'Bearer '+tokens[slug],...options.headers}})
}
async function open(t,slug,live=false){
  const ctx=await browser.newContext({reducedMotion:'reduce'})
  t.after(()=>ctx.close())
  const page=await ctx.newPage()
  const errors=[]
  const diagnostics=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')diagnostics.push(m.text().replace(/token=[^\s']+/g,'token=…'))})
  page.on('requestfailed',r=>diagnostics.push(new URL(r.url()).pathname+' '+r.failure()?.errorText))
  t.after(()=>assert.deepEqual(errors,[]))
  page.setDefaultTimeout(20000)
  await page.addInitScript(token=>localStorage.setItem('casal.token',token),tokens[slug])
  await page.goto(url+'tests/album-privacy.html'+(live?'?live':''))
  await page.locator('.ab-cover').waitFor({timeout:60000})
  if(live)await page.waitForFunction(()=>window.albumOnline?.(),null,{timeout:45000})
    .catch(e=>{throw Error(e.message+' '+JSON.stringify({errors,diagnostics}))})
  await page.locator('.ab-cover').click()
  await page.locator('.ab-open:not(.ab-moving-cover)').waitFor()
  return page
}
const btn=(p,name)=>p.getByRole('button',{name,exact:true})
async function sharing(page){
  const summary=page.locator('details > summary').filter({hasText:/^Compartilhamento$/})
  await summary.waitFor()
  if(!await summary.evaluate(el=>el.parentElement.open))await summary.click()
}
const grant=p=>btn(p,'Compartilhar')
const revoke=p=>btn(p,'Tornar privada')
const title='Folha fictícia privada'
const body='Anotação visível somente após liberação'
test('Histórico sem autor continua visível nos dois perfis sem atribuir titularidade',async t=>{
  for(const slug of ['ela','ele']){
    const p=await open(t,slug)
    await p.getByRole('heading',{name:'Antiga fictícia'}).waitFor()
    await sharing(p)
    await p.getByRole('group',{name:'Acesso à página 1'}).getByText('Página 1 · Compartilhada',{exact:true}).waitFor()
    assert.equal(await btn(p,'Editar página 1').count(),0)
    assert.equal(await grant(p).count(),0)
    assert.equal(await revoke(p).count(),0)
    const result=await request(slug,'/'+legacy+'/sharing',{method:'PUT',body:JSON.stringify({revision:1,shared:false})})
    assert.equal(result.status,403)
  }
})
test('Titular cria folha privada, compartilha e revoga com foto ampliada no outro perfil',async t=>{
  const owner=await open(t,'ela'),peer=await open(t,'ele',true)
  await owner.locator('.ab-right article[aria-label="Página 2"]').click()
  await owner.getByText(/A nova folha será privada/).waitFor()
  await owner.getByLabel('Título',{exact:true}).fill(title)
  await owner.getByLabel('Lembrança',{exact:true}).fill(body)
  await btn(owner,'Fotografias').click()
  await owner.locator('input[type=file]').first().setInputFiles({name:'teste.gif',mimeType:'image/gif',
    buffer:Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')})
  await btn(owner,'Guardar página').click()
  await owner.getByRole('heading',{name:title}).waitFor()
  await sharing(owner)
  await owner.getByRole('group',{name:'Acesso à página 2'}).getByText('Página 2 · Privada',{exact:true}).waitFor()
  const entry=(await (await request('ela')).json()).pages.find(p=>p.title===title)
  assert.ok(entry.is_owner && !entry.shared)
  assert.equal((await request('ele','/'+entry.key)).status,404)
  assert.ok(!(await (await request('ele')).json()).pages.some(p=>p.key===entry.key))
  await owner.route('**'+base+'/'+entry.key+'/sharing',r=>r.abort('failed'),{times:1})
  await grant(owner).click()
  await owner.getByRole('alert').waitFor()
  assert.equal((await request('ele','/'+entry.key)).status,404)
  await sharing(owner)
  await owner.getByRole('group',{name:'Acesso à página 2'}).getByText('Página 2 · Privada',{exact:true}).waitFor()
  await grant(owner).click()
  await peer.getByRole('heading',{name:title}).waitFor()
  await sharing(peer)
  assert.equal(await grant(peer).count(),0)
  assert.equal(await btn(peer,'Editar página 2').count(),0)
  assert.equal(await revoke(peer).count(),0)
  const zoom=btn(peer,'Ampliar foto 1 da página 2')
  await zoom.click()
  await peer.locator('.ab-lightbox[open]').waitFor()
  const image=await peer.locator('.ab-lightbox img').getAttribute('src')
  // Hold the index after the WS invalidation. Content must already have disappeared.
  const gate=Promise.withResolvers(),started=Promise.withResolvers()
  await peer.route('**'+base,async route=>{
    started.resolve()
    await gate.promise
    await route.continue()
  },{times:1})
  try{
    await revoke(owner).click()
    await Promise.race([started.promise,peer.waitForRequest('**'+base)])
    await peer.locator('.ab-lightbox').waitFor({state:'detached'})
    assert.equal(await peer.getByText(body,{exact:true}).count(),0)
    assert.equal(await peer.getByRole('heading',{name:title}).count(),0)
    assert.equal((await fetch(new URL(image,backend.api))).status,404)
  }finally{gate.resolve()}
  await sharing(owner)
  await owner.getByRole('group',{name:'Acesso à página 2'}).getByText('Página 2 · Privada',{exact:true}).waitFor()
  assert.equal((await request('ele','/'+entry.key)).status,404)
  assert.equal((await request('ela','/'+entry.key)).status,200)

  // A detail GET already authorized before a second revocation must not restore its contents.
  const detailGate=Promise.withResolvers(),intercepted=Promise.withResolvers(),delivered=Promise.withResolvers()
  await peer.route('**'+base+'/'+entry.key,async route=>{
    const response=await route.fetch()
    intercepted.resolve(response.status())
    await detailGate.promise
    try{await route.fulfill({response})}finally{delivered.resolve()}
  },{times:1})
  try{
    await grant(owner).click()
    assert.equal(await intercepted.promise,200)
    const revokedIndex=peer.waitForResponse(r=>r.url().endsWith(base) && r.ok())
    await revoke(owner).click()
    await revokedIndex
  }finally{detailGate.resolve()}
  await delivered.promise
  await peer.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(await peer.getByText(body,{exact:true}).count(),0)
  assert.equal(await peer.locator('.ab-photo-zoom,.ab-lightbox').count(),0)
})
