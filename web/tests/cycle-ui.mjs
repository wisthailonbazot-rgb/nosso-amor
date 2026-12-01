import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium,webkit} from 'playwright'
import {createServer} from 'vite'
import react from '@vitejs/plugin-react'
import {startApi} from './disposable-api.mjs'
import {addDays,prettyDay} from '../src/lib/dates.js'

let temp,server,vite,browser,url
const tokens={}
const root=fileURLToPath(new URL('../',import.meta.url))
async function login(origin,slug){
  const r=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({slug,password:'teste-'+slug})})
  assert.equal(r.status,200)
  return (await r.json()).token
}
before(async()=>{
  temp=await mkdtemp(path.join(tmpdir(),'casal-cycle-ui-'))
  server=await startApi(temp,{cycleOwner:'ela'})
  for(const slug of ['ela','ele']){
    tokens[slug]=await login(server.api,slug)
  }
  vite=await createServer({root,cacheDir:path.join(temp,'vite'),configFile:false,envDir:false,plugins:[react()],
    optimizeDeps:{entries:['tests/cycle-ui.jsx']},logLevel:'error',server:{host:'127.0.0.1',port:0,
      hmr:false,watch:null,fs:{allow:[root,temp]},proxy:{'/api':server.api}}})
  await vite.listen()
  url=vite.resolvedUrls.local[0]+'cycle-ui.html'
  browser=process.env.CYCLE_UI_WEBKIT==='1' ? await webkit.launch() :
    await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{})
})
after(async()=>{
  await browser?.close()
  await vite?.close()
  await server?.close()
  if(temp)await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:100})
})
async function api(method,endpoint,body){
  const r=await fetch(server.api+'/api/cycle'+endpoint,{method,headers:{Authorization:'Bearer '+tokens.ela,
    'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert.ok(r.ok,endpoint+' '+r.status)
  return r.json()
}
async function screen(t,{slug='ela',historico=true,setup,timezoneId='America/Sao_Paulo',clock}={}){
  const ctx=await browser.newContext({timezoneId})
  t.after(()=>ctx.close())
  const page=await ctx.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  t.after(()=>assert.deepEqual(errors,[]))
  page.setDefaultTimeout(10000)
  await page.addInitScript(token=>localStorage.setItem('casal.token',token),tokens[slug])
  if(clock)await page.clock.setFixedTime(clock)
  await page.route('**/cycle-ui.html',route=>route.fulfill({contentType:'text/html',body:
    '<main></main><script type="module" src="/tests/cycle-ui.jsx"></script>'}))
  if(setup)await setup(page)
  await page.goto(url)
  if(historico && !setup)await historicMonth(page)
  return page
}
async function historicMonth(page){
  await page.getByLabel('Ir para o mês').fill('2024-02')
  await button(page,'1 de fevereiro de 2024').waitFor()
}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const day=(p,n)=>p.locator('.cal-day').filter({hasText:new RegExp('^'+n+'$')})
const notes=p=>p.getByLabel('Anotação')
const save=p=>button(p,'Salvar o dia')
async function openDay(p,n){await day(p,n).click();await notes(p).waitFor()}
function deferred(){
  let resolve
  const promise=new Promise(r=>{resolve=r})
  return {promise,resolve}
}
// Hold a real response after the disposable backend has processed it.
async function hold(page,pattern){
  const ready=deferred(),release=deferred(),done=deferred()
  await page.route(pattern,async route=>{
    const response=await route.fetch()
    ready.resolve()
    await release.promise
    try{await route.fulfill({response})}finally{done.resolve()}
  },{times:1})
  return {ready:ready.promise,release:async()=>{release.resolve();await done.promise}}
}
test('Fevereiro bissexto, virada do ano e resposta antiga não trocam os dias do mês',async t=>{
  const p=await screen(t)
  await day(p,29).waitFor()
  assert.equal(await p.locator('.cal-day').count(),29)
  const late=await hold(p,'**/calendar?start=2024-01-01*')
  await button(p,'Mês anterior').click()
  await late.ready
  await button(p,'Mês anterior').click()
  await p.getByText('dezembro 2023',{exact:true}).waitFor()
  await day(p,31).waitFor()
  await late.release()
  await openDay(p,31)
  await p.getByText('31 de dezembro de 2023',{exact:true}).waitFor()
})
test('Troca rápida de dia mantém a nota e a gravação na data certa',async t=>{
  await api('PUT','/day/2024-02-01',{notes:'Primeiro fictício'})
  await api('PUT','/day/2024-02-02',{notes:'Segundo fictício'})
  const p=await screen(t),late=await hold(p,'**/day/2024-02-01')
  await day(p,1).click()
  await late.ready
  await openDay(p,2)
  await late.release()
  await p.waitForTimeout(100)
  assert.equal(await notes(p).inputValue(),'Segundo fictício')
  await notes(p).fill('Editado no segundo')
  await save(p).click()
  await p.locator('.alert-ok').waitFor()
  assert.equal((await api('GET','/day/2024-02-01')).log.notes,'Primeiro fictício')
  assert.equal((await api('GET','/day/2024-02-02')).log.notes,'Editado no segundo')
})
test('Falhas de leitura inicial, calendário e dia permitem tentar novamente',async t=>{
  const p=await screen(t,{setup:p=>p.route('**/api/cycle',r=>r.abort('failed'),{times:1})})
  await button(p,'Tentar novamente').click()
  await historicMonth(p)
  await day(p,1).waitFor()
  await p.route('**/calendar?start=2024-01-01*',r=>r.abort('failed'),{times:1})
  await button(p,'Mês anterior').click()
  await button(p,'Tentar novamente').waitFor()
  assert.equal(await p.locator('.cal-day').count(),0)
  await button(p,'Tentar novamente').click()
  await p.route('**/day/2024-01-01',r=>r.abort('failed'),{times:1})
  await day(p,1).click()
  await button(p,'Tentar novamente').click()
  await notes(p).waitFor()
})
test('Duas abas preservam campos distintos e avisam sobre conflito no mesmo campo',async t=>{
  const a=await screen(t),b=await screen(t)
  await openDay(a,3);await openDay(b,3)
  await notes(a).fill('Texto da primeira aba')
  await a.route('**/day/2024-02-03',r=>r.request().method()==='PUT'?r.abort('failed'):r.fallback())
  await save(a).click()
  await a.locator('.alert-error').waitFor()
  assert.equal(await notes(a).inputValue(),'Texto da primeira aba')
  await a.unroute('**/day/2024-02-03')
  await save(a).click()
  await a.locator('.alert-ok').waitFor()
  await b.locator('.tilt-2').getByRole('button',{name:'4',exact:true}).click()
  await save(b).click()
  await b.locator('.alert-ok').waitFor()
  let row=(await api('GET','/day/2024-02-03')).log
  assert.equal(row.notes,'Texto da primeira aba')
  assert.equal(row.energy,4)
  await notes(a).fill('Novo rascunho')
  await notes(b).fill('Outro texto confirmado')
  await Promise.all([b.waitForResponse(r=>r.url().endsWith('/day/2024-02-03') &&
    r.request().method()==='PUT' && r.ok()),save(b).click()])
  await save(a).click()
  await button(a,'Recarregar registro').waitFor()
  assert.equal(await notes(a).inputValue(),'Novo rascunho')
  assert.equal((await api('GET','/day/2024-02-03')).log.notes,'Outro texto confirmado')
  await button(a,'Recarregar registro').click()
  await a.waitForFunction(()=>document.querySelector('textarea')?.value==='Outro texto confirmado')
})
test('Dia futuro não abre edição e fluxo isolado marca o calendário',async t=>{
  const p=await screen(t)
  const {today}=await api('GET','')
  const futuro=addDays(today,1)
  await p.getByLabel('Ir para o mês').fill(futuro.slice(0,7))
  await button(p,prettyDay(futuro)).waitFor()
  assert.equal(await button(p,prettyDay(futuro)).isDisabled(),true)
  await historicMonth(p)
  await openDay(p,5)
  const options=(await api('GET','')).options
  await button(p,options.flow.find(f=>f.code==='light').label).click()
  await save(p).click()
  await day(p,5).locator('.cal-dot').waitFor()
})
async function salvarJuntos(a,b,endpoint){
  const release=deferred(),payloads=[]
  const isPut=r=>r.url().endsWith(endpoint) && r.method()==='PUT'
  for(const page of [a,b])await page.route('**'+endpoint,async route=>{
    payloads.push(route.request().postDataJSON())
    await release.promise
    await route.continue()
  },{times:1})
  const responses=Promise.all([a,b].map(page=>page.waitForResponse(r=>isPut(r.request()))))
  try{
    await Promise.all([a.waitForRequest(isPut),b.waitForRequest(isPut),save(a).click(),save(b).click()])
  }finally{release.resolve()}
  return {codes:(await responses).map(r=>r.status()),payloads}
}
test('Dois aparelhos enviam PUTs simultâneos e o backend arbitra cada campo, inclusive com cliente antigo',async t=>{
  const endpoint='/day/2024-02-04'
  await api('PUT',endpoint,{notes:'Base anterior'})
  const a=await screen(t),b=await screen(t)
  await openDay(a,4);await openDay(b,4)
  await notes(a).fill('Primeira gravação')
  await notes(b).fill('Rascunho concorrente')
  const {codes,payloads}=await salvarJuntos(a,b,endpoint)
  assert.deepEqual(codes.toSorted(),[200,409])
  assert.deepEqual(payloads.map(p=>p.expected),[{notes:'Base anterior'},{notes:'Base anterior'}])
  const winner=codes[0]===200?'Primeira gravação':'Rascunho concorrente'
  const other=codes[0]===200?b:a
  await button(other,'Recarregar registro').waitFor()
  assert.notEqual(await notes(other).inputValue(),winner)
  assert.equal((await api('GET',endpoint)).log.notes,winner)
  // Retrying the winning intent and a legacy write to an independent field both succeed.
  await api('PUT',endpoint,{notes:winner,expected:{notes:'Base anterior'}})
  await api('PUT',endpoint,{energy:5})
  const row=(await api('GET',endpoint)).log
  assert.equal(row.energy,5)
  assert.equal(row.notes,winner)
})
test('Dois PUTs simultâneos em campos distintos retornam 200 e o banco conserva os dois',async t=>{
  const a=await screen(t),b=await screen(t)
  await openDay(a,6);await openDay(b,6)
  await notes(a).fill('Nota independente')
  await b.locator('.tilt-2').getByRole('button',{name:'5',exact:true}).click()
  const endpoint='/day/2024-02-06'
  const {codes,payloads}=await salvarJuntos(a,b,endpoint)
  assert.deepEqual(codes,[200,200])
  assert.deepEqual(payloads.find(p=>p.notes)?.expected,{notes:''})
  assert.deepEqual(payloads.find(p=>p.energy)?.expected,{energy:null})
  const {log}=await api('GET',endpoint)
  assert.equal(log.notes,'Nota independente')
  assert.equal(log.energy,5)
})
test('Perfil parceiro respeita resumo, completo e privado dentro da tela',async t=>{
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  const n=Number(today.slice(-2))
  await api('PUT','/day/'+today,{notes:'Somente no completo',energy:3})
  await api('PUT','/privacy',{share:'resumo'})
  const p=await screen(t,{slug:'ele',historico:false})
  await day(p,n).waitFor()
  assert.equal(await day(p,n).isDisabled(),true)
  assert.equal(await p.getByText('Somente no completo').count(),0)
  await api('PUT','/privacy',{share:'completo'})
  await p.reload()
  await day(p,n).click()
  await p.getByText('Somente no completo',{exact:true}).waitFor()
  assert.equal(await save(p).count(),0)
  assert.equal(await button(p,'Começou hoje').count(),0)
  await api('PUT','/privacy',{share:'nada'})
  await p.reload()
  await p.getByText('O ciclo está privado.').waitFor()
  assert.equal(await p.locator('.cal-day, textarea').count(),0)
  await api('PUT','/privacy',{share:'resumo'})
})
test('Privacidade avisa falha e confirma uma vez no store sem WebSocket',async t=>{
  await api('PUT','/privacy',{share:'resumo'})
  const p=await screen(t)
  const full=p.getByRole('button',{name:/^Tudo/})
  await p.route('**/privacy',r=>r.abort('failed'),{times:1})
  await full.click()
  await p.locator('.alert-error').waitFor()
  assert.deepEqual(await p.evaluate(()=>privacyCalls),[])
  const late=await hold(p,'**/privacy')
  await full.click()
  await late.ready
  const locked=await full.isDisabled()
  const calls=await p.evaluate(()=>privacyCalls)
  await late.release()
  assert.equal(locked,true)
  assert.deepEqual(calls,[])
  await p.waitForFunction(()=>window.privacyCalls.length===1)
  assert.deepEqual(await p.evaluate(()=>privacyCalls),['completo'])
  assert.equal(await p.evaluate(()=>window.readCyclePrivacy()),'completo')
  assert.equal((await api('GET','')).privacy,'completo')
})
test('Histórico completo é somente leitura e a revogação oculta a nota antes do GET de atualização',async t=>{
  const segredo='Registro histórico fictício'
  await api('PUT','/day/2024-02-08',{notes:segredo,energy:3})
  await api('PUT','/day/2024-02-09',{notes:'Resposta histórica retida'})
  await api('PUT','/privacy',{share:'completo'})
  const p=await screen(t,{slug:'ele'})
  await day(p,8).click()
  await p.getByText(segredo,{exact:true}).waitFor()
  assert.equal(await notes(p).count(),0)
  const vista=await hold(p,'**/api/cycle')
  await api('PUT','/privacy',{share:'resumo'})
  await p.evaluate(()=>refreshCyclePrivacy())
  try{
    await vista.ready
    await p.getByText(segredo,{exact:true}).waitFor({state:'detached'})
    assert.equal(await p.locator('.cal-dot').count(),0)
  }finally{await vista.release()}
  await p.getByText('Como ajudar hoje').waitFor()
  await api('PUT','/privacy',{share:'completo'})
  await p.evaluate(()=>refreshCyclePrivacy())
  await p.waitForFunction(()=>[...document.querySelectorAll('.cal-day')].some(b=>b.textContent==='9' && !b.disabled))
  const late=await hold(p,'**/day/2024-02-09')
  await day(p,9).click()
  await late.ready
  try{
    await api('PUT','/privacy',{share:'nada'})
    await p.evaluate(()=>refreshCyclePrivacy())
    await p.getByText('O ciclo está privado.').waitFor()
  }finally{await late.release()}
  assert.equal(await p.getByText('Resposta histórica retida').count(),0)
  assert.equal(await p.locator('.cal-day').count(),0)
})
for(const falha of [false,true]){
  test('Evento perdido entre /me e Ciclo revalida o parceiro '+(falha?'após falha e nova tentativa':'sem WebSocket'),async t=>{
    await api('PUT','/privacy',{share:'resumo'})
    let consultas=0,meses=0,pendente
    const p=await screen(t,{slug:'ele',setup:async page=>{
      page.on('request',r=>{
        if(r.url().endsWith('/api/me'))consultas++
        if(r.url().includes('/cycle/calendar?'))meses++
      })
      await page.route('**/api/cycle',async route=>{
        await api('PUT','/privacy',{share:'completo'})
        if(falha)await page.route('**/api/me',req=>req.abort('failed'),{times:1})
        else pendente=await hold(page,'**/api/me')
        await route.continue()
      },{times:1})
    }})
    if(falha){
      await button(p,'Tentar novamente').waitFor()
      assert.equal(await p.locator('.cal-day').count(),0)
      pendente=await hold(p,'**/api/me')
      await button(p,'Tentar novamente').click()
    }
    await p.getByText('Atualizando compartilhamento…').waitFor()
    try{
      await pendente.ready
      assert.equal(meses,0)
      assert.equal(await p.locator('.cal-day, .cal-dot').count(),0)
      assert.equal(await p.evaluate(()=>readCyclePrivacy()),'resumo')
    }finally{await pendente.release()}
    await day(p,1).waitFor()
    assert.equal(await p.evaluate(()=>readCyclePrivacy()),'completo')
    assert.equal(consultas,falha?3:2)
  })
}
test('Início e fim pelo dia, correção e exclusão confirmada preservam o diário',async t=>{
  await api('PUT','/day/2024-02-10',{notes:'Anotação que deve ficar',energy:4})
  const p=await screen(t)
  const period=()=>api('GET','/periods?before=2024-03-01&limit=1').then(r=>r.items[0])
  await openDay(p,10)
  await button(p,'Marcar início neste dia').click()
  await button(p,'Apagar período').waitFor()
  assert.deepEqual(await period(),{start_day:'2024-02-10',end_day:null})
  await openDay(p,13)
  await button(p,'Definir fim neste dia').click()
  await p.getByText(/fim em 13 de fevereiro de 2024/).waitFor()
  await openDay(p,12)
  await button(p,'Definir fim neste dia').click()
  await p.getByText(/fim em 12 de fevereiro de 2024/).waitFor()
  assert.equal((await period()).end_day,'2024-02-12')
  p.once('dialog',dialog=>dialog.dismiss())
  await button(p,'Apagar período').click()
  assert.equal((await period()).start_day,'2024-02-10')
  let confirmacao
  p.once('dialog',dialog=>{confirmacao=[dialog.type(),dialog.message()];return dialog.accept()})
  await button(p,'Apagar período').click()
  await p.getByText('Período apagado.').waitFor()
  assert.equal(confirmacao[0],'confirm')
  assert.match(confirmacao[1],/10 de fevereiro de 2024/)
  assert.equal(await period(),undefined)
  await openDay(p,10)
  assert.equal(await notes(p).inputValue(),'Anotação que deve ficar')
  assert.equal((await api('GET','/day/2024-02-10')).log.energy,4)
  await openDay(p,11)
  await button(p,'Marcar início neste dia').click()
  await button(p,'Apagar período').waitFor()
  assert.equal((await period()).start_day,'2024-02-11')
  await api('DELETE','/period/2024-02-11')
})
test('Encerrar período usa o estado gravado e impede reabrir o mesmo início',async t=>{
  const lastWeek=new Date(Date.now()-7*86400000)
  const earlier=lastWeek.toLocaleDateString('en-CA',{timeZone:'America/Sao_Paulo'})
  await api('POST','/period',{start_day:earlier})
  const {today}=await api('GET','')
  const p=await screen(t,{historico:false,timezoneId:'Pacific/Kiritimati',clock:new Date(today+'T20:00:00Z')})
  assert.notEqual(await p.evaluate(()=>new Date().getDate()),Number(today.slice(-2)))
  assert.equal(await p.getByLabel('Ir para o mês').inputValue(),today.slice(0,7))
  await p.locator('.m-hoje').waitFor()
  assert.equal(await p.locator('.m-hoje').getAttribute('aria-label'),prettyDay(today))
  await button(p,'Começou hoje').click()
  await p.getByRole('alert').filter({hasText:/sobrepõe|em aberto/}).waitFor()
  await button(p,'Acabou').click()
  await button(p,'Acabou').waitFor({state:'detached'})
  assert.equal((await api('GET','/periods')).items[0].end_day,today)
  await api('DELETE','/period/'+earlier)
  await p.reload()
  await button(p,'Começou hoje').click()
  await button(p,'Acabou').click()
  await p.getByText('Fim da menstruação registrado.').waitFor()
  await button(p,'Acabou').waitFor({state:'detached'})
  assert.equal(await button(p,'Começou hoje').isDisabled(),true)
  const {items}=await api('GET','/periods')
  assert.equal(items.length,1)
  assert.equal(items[0].end_day,items[0].start_day)
  assert.equal(items[0].start_day,today)
})
test('Sem titular configurado a tela exibe o motivo e não busca calendário nem registro',async t=>{
  const directory=await mkdtemp(path.join(temp,'sem-titular-'))
  const other=await startApi(directory,{cycleOwner:''})
  t.after(()=>other.close())
  const token=await login(other.api,'ela'),paths=[]
  const p=await screen(t,{setup:page=>page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname
    paths.push(path)
    const response=await route.fetch({url:other.api+path,headers:{...route.request().headers(),authorization:'Bearer '+token}})
    await route.fulfill({response})
  })})
  await p.getByText('Ninguém está registrando ciclo neste app.').waitFor()
  assert.deepEqual(paths.filter(path=>path.startsWith('/api/cycle')),['/api/cycle'])
  assert.equal(await p.locator('.cal-day, textarea').count(),0)
})
