// node --test tests/house-designs-browser.mjs (HOUSE_DESIGN_BROWSER=webkit para WebKit)
import assert from 'node:assert/strict'
import {mkdir, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {chromium, webkit} from 'playwright'
import {build, preview} from 'vite'
import {startApi} from './disposable-api.mjs'

test('projetos compartilhados no editor: comparar, cancelar, aplicar e ajustar posse', {timeout:150000}, async () => {
  const root = fileURLToPath(new URL('../',import.meta.url))
  const directory = await mkdtemp(path.join(tmpdir(),'casal-design-browser-'))
  const outDir = path.join(directory,'dist')
  let api, app, browser
  try {
    api = await startApi(directory)
    await build({root,logLevel:'error',build:{outDir}})
    app = await preview({root,logLevel:'error',build:{outDir},preview:{host:'127.0.0.1',port:0,
      proxy:{'/api':api.api,'/ws':{target:api.api,ws:true}}}})
    const baseURL = 'http://127.0.0.1:' + app.httpServer.address().port
    browser = process.env.HOUSE_DESIGN_BROWSER === 'webkit'
      ? await webkit.launch() : await chromium.launch({channel:'chrome'})
    const errors = []
    async function profile(slug,width) {
      const context = await browser.newContext({baseURL,viewport:{width,height:760},hasTouch:true,serviceWorkers:'block'})
      const login = await context.request.post('/api/auth/login',{data:{slug,password:'teste-'+slug}})
      assert.equal(login.status(),200)
      const {token} = await login.json()
      await context.addInitScript(t => localStorage.setItem('casal.token',t),token)
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      page.on('pageerror', e => errors.push(e.message))
      async function request(method,url,data) {
        const result = await context.request.fetch(url,{method,data,headers:{Authorization:'Bearer '+token}})
        assert.ok(result.ok(),await result.text())
        return result.json()
      }
      const button = name => page.getByRole('button',{name,exact:true})
      async function edit() {
        await page.bringToFront()
        await button('Reformar').click()
        await page.getByText('Projetos do cômodo',{exact:true}).click()
      }
      return {page,request,button,edit}
    }
    const ele = await profile('ele',320), ela = await profile('ela',390)
    const room = async code => (await ele.request('GET','/api/house')).rooms.find(r => r.code===code)
    const save = async (player,code,fields) => player.request('PUT','/api/house/room/'+code+'/layout',{
      revision:(await room(code)).revision,...fields,
    })
    const initial = await ele.request('GET','/api/house')
    const ownedSofas = initial.catalog.find(item => item.code==='house_sofa')?.owned || 0
    if (!ownedSofas) await ele.request('POST','/api/shop/buy',{code:'house_sofa',quantity:1})
    assert.equal((await ele.request('GET','/api/house')).catalog.find(item => item.code==='house_sofa').owned,1)
    for (const code of ['house_piso_madeira','house_parede_rosa']) {
      await ele.request('POST','/api/shop/buy',{code,quantity:1})
    }
    await ela.request('POST','/api/house/room/quarto/unlock')
    const sofa = {code:'house_sofa',col:1,row:1,dir:0}
    const layout = {floor:'madeira',wall:'rosa',tiles:[{material:'seixo',col:1,row:3}],
      partitions:[{axis:'h',col:5,row:3,kind:'window',height:'half'}],items:[sofa]}
    const clear = {floor:'padrao',wall:'padrao',items:[],tiles:[],partitions:[]}
    async function clearFromOtherPhone() {
      const nextRevision = (await room('sala')).revision + 1
      const received = ela.page.waitForResponse(async response => {
        if (new URL(response.url()).pathname !== '/api/house' || !response.ok()) return false
        const state = await response.json()
        return state.rooms.find(r => r.code === 'sala').revision === nextRevision
      })
      await save(ele,'sala',clear)
      await received
    }
    await save(ele,'sala',layout)
    await ele.page.goto('/casa')
    await ela.page.goto('/casa')
    await ela.edit()
    await ela.page.getByText('Nenhum projeto guardado neste cômodo.').waitFor()
    await ele.edit()
    // O mosaico do rascunho fica diferente do salvo antes de guardar o projeto.
    await ele.page.getByText('Desenhar na vista superior').click()
    await ele.page.getByRole('button',{name:/^Coluna 1, linha 1,/}).click()
    await ele.page.getByText('2 / 80 quadrados').waitFor()
    await ele.page.getByLabel('Nome do projeto').fill('Sala de domingo')
    await ele.button('Guardar decoração salva').click()
    const open = ela.button('Abrir Sala de domingo como rascunho')
    await open.waitFor()
    await ele.button('Cancelar').click()
    await ela.page.bringToFront()
    await ela.button('Cancelar').click()
    await clearFromOtherPhone()
    const before = await room('sala')
    await ela.edit()
    await open.click()
    const original = ela.button('Ver decoração salva'), apply = ela.button('Salvar para nós dois')
    await original.waitFor()
    await ela.page.getByText('1 / 80 quadrados').waitFor()
    await original.click()
    assert.ok(await apply.isDisabled())
    await ela.button('Voltar ao rascunho').click()
    await ela.page.getByRole('button',{name:/Desfazer/}).click()
    await ela.page.getByText('0 / 80 quadrados').waitFor()
    await open.click()
    await original.waitFor()
    await ela.button('Cancelar').click()
    assert.deepEqual(await room('sala'),before)
    await ela.edit()
    await open.click()
    await original.waitFor()
    await apply.click()
    await ela.page.getByText('Decoração de Sala salva.').waitFor()
    const applied = await room('sala')
    for (const key of ['tiles','partitions','wall','floor']) assert.deepEqual(applied[key],layout[key])
    assert.deepEqual(applied.items.map(({code,col,row,dir}) => ({code,col,row,dir})),[sofa])
    // O parceiro usa a única unidade enquanto o projeto já está aberto.
    await clearFromOtherPhone()
    await ela.edit()
    await open.click()
    await original.waitFor()
    await save(ele,'quarto',{items:[sofa]})
    await ela.page.getByText(/1 unidade indisponível.*1 em outro cômodo/).waitFor()
    assert.ok(await apply.isDisabled())
    await ela.button('Móveis').click()
    assert.ok(await ela.page.getByRole('button',{name:/Sofá.*0 para colocar/i}).isDisabled())
    await ela.page.getByLabel('Objetos neste cômodo').selectOption({index:1})
    await ela.button('Guardar').click()
    assert.ok(await apply.isEnabled())
    if (process.env.HOUSE_SCREENSHOT_DIR) {
      await mkdir(process.env.HOUSE_SCREENSHOT_DIR,{recursive:true})
      await ela.page.getByText('Projetos do cômodo',{exact:true}).evaluate(el => el.scrollIntoView({block:'start'}))
      await ela.page.screenshot({path:path.join(process.env.HOUSE_SCREENSHOT_DIR,'projetos-390.png')})
    }
    await apply.click()
    await ela.page.getByText('Decoração de Sala salva.').waitFor()
    assert.equal((await room('sala')).items.length,0)
    assert.equal((await room('quarto')).items[0].code,'house_sofa')
    // A edição do parceiro prevalece se ele salvar com a escolha aberta.
    await ela.edit()
    await ela.page.getByLabel('Nome do projeto').fill('SALA de DOMINGO')
    await ela.button('Guardar decoração salva').click()
    await ela.page.getByText(/Já existe um projeto com esse nome/).waitFor()
    await open.click()
    await original.waitFor()
    await save(ele,'sala',{...clear,tiles:layout.tiles,wall:'rosa'})
    await ela.page.getByText(/O outro aparelho salvou uma mudança/).waitFor()
    assert.ok(await apply.isDisabled())
    await ela.button('Cancelar').click()
    assert.equal((await room('sala')).wall,'rosa')
    // A confirmação pode ser cancelada. Excluir o projeto preserva a casa.
    await ela.edit()
    await ela.button('Excluir Sala de domingo').click()
    await ela.button('Manter projeto').click()
    await open.waitFor()
    await ela.button('Excluir Sala de domingo').click()
    await ela.button('Confirmar exclusão').click()
    await ela.page.getByText('Nenhum projeto guardado neste cômodo.').waitFor()
    assert.deepEqual((await room('sala')).tiles,layout.tiles)
    assert.deepEqual(errors,[])
  } finally {
    await browser?.close()
    await app?.close()
    await api?.close()
    await rm(directory,{recursive:true,force:true,maxRetries:4})
  }
})
