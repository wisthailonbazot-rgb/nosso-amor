import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {startApi} from './disposable-api.mjs'

test('repetir cuidados no jardim e concluir o trecho do passeio antes do fim da animação',async()=>{
  const temp=await mkdtemp(join(tmpdir(),'pet-voluntario-'))
  const api=await startApi(temp)
  let vite,browser
  try {
    vite=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),logLevel:'error',
      cacheDir:join(temp,'vite'),server:{host:'127.0.0.1',port:0,
        proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
    await vite.listen()
    browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
    const ctx=await browser.newContext({baseURL:'http://127.0.0.1:'+vite.httpServer.address().port,
      viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'})
    const login=await ctx.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
    assert.ok(login.ok())
    const {token}=await login.json(),headers={Authorization:'Bearer '+token}
    const adopted=await ctx.request.post('/api/pet/choose',{headers,data:{species:'gato',name:'Lua'}})
    assert.ok(adopted.ok())
    const bought=await ctx.request.post('/api/shop/buy',{headers,data:{code:'pet_bolinha',quantity:1}})
    assert.ok(bought.ok())
    await ctx.addInitScript(token=>localStorage.setItem('casal.token',token),token)
    const page=await ctx.newPage()
    const button=name=>page.getByRole('button',{name,exact:true})
    async function post(control,path){
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname===path),
        control.click(),
      ])
      assert.ok(response.ok(),await response.text())
      return response.json()
    }
    await page.goto('/pet')
    await button('Cuidar de Lua').click()
    for(const [label,action] of [['Carinho','cuddle'],['Chamar','call']]){
      const first=await post(button(label),'/api/pet/'+action)
      const second=await post(button(label),'/api/pet/'+action)
      if(action==='call')assert.ok(second.pet.interaction.id>first.pet.interaction.id)
      else {assert.ok(first.coins>0);assert.equal(second.coins,0)}
    }
    await button('Brincar').click()
    const toy=page.locator('button.pet-item').filter({hasText:'Bolinha'})
    const first=await post(toy,'/api/pet/play')
    const second=await post(toy,'/api/pet/play')
    assert.equal(second.pet.stats.energy,first.pet.stats.energy-8)
    // Keep both the stage and throw controls on screen during the actual ball animation.
    await page.setViewportSize({width:1000,height:1200})
    const session=await post(button('Rolar bolinha'),'/api/pet/play-session/start')
    const fetchPath='/api/pet/play-session/'+session.id
    for(let ordinal=1;ordinal<=3;ordinal++){
      const [finished,returned]=await Promise.all([
        ordinal===3 ? page.waitForResponse(r=>new URL(r.url()).pathname===fetchPath+'/finish') : null,
        post(button('Jogar perto'),fetchPath+'/return'),
      ])
      assert.equal(returned.progress.returns,ordinal)
      if(finished)assert.equal((await finished.json()).status,'completed')
    }
    await page.goto('/cidade')
    await button('Ver mapa fixo').click()
    const walk=await post(button('Sair para passear'),'/api/pet/walk/start')
    const path='/api/pet/walk/'+walk.id
    const going=await post(page.locator('button[data-place=mercado]'),path+'/go')
    const arrived=await post(button('Chegar agora'),path+'/arrive')
    assert.deepEqual(arrived.progress.visits,['mercado'])
    assert.ok(Date.parse(arrived.progress.at_since)<Date.parse(going.progress.leg.arrives_at))
    await post(button('Voltar para casa'),path+'/go')
    assert.equal((await post(button('Chegar agora'),path+'/arrive')).status,'completed')
  } finally {
    await browser?.close()
    await vite?.close()
    await api.close()
    await rm(temp,{recursive:true,force:true,maxRetries:8,retryDelay:125})
  }
})
