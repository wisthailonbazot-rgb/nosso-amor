// node --test tests/house-paving-browser.mjs
// Dois perfis do Chrome, API real e SQLite temporário. HOUSE_SCREENSHOT_DIR
// permite guardar as capturas da rodada fora do repositório.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp, mkdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {backend, python, startApi} from './disposable-api.mjs'
import test from 'node:test'
import {chromium} from 'playwright'
import {createServer} from 'vite'

const web = fileURLToPath(new URL('../', import.meta.url))
test('pisos e divisórias em 3D e 2D, acesso, conflitos entre perfis e limpeza', {timeout:120000}, async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'paving-browser-'))
  const server = await startApi(temp)
  const {api,env} = server
  let vite, browser
  try {
    vite = await createServer({root:web, logLevel:'error', cacheDir:path.join(temp,'node_modules','.vite'),
      server:{host:'127.0.0.1', port:0, hmr:{overlay:false}, proxy:{'/api':api, '/ws':{target:api,ws:true}}}})
    await vite.listen()
    const url = 'http://127.0.0.1:' + vite.httpServer.address().port
    browser = await chromium.launch({channel:process.env.HOUSE_BROWSER || 'chrome'})
    const errors = []
    async function profile(slug, width) {
      const context = await browser.newContext({viewport:{width,height:840}, hasTouch:true, serviceWorkers:'block'})
      const login = await context.request.post(api + '/api/auth/login', {data:{slug,password:'teste-' + slug}})
      assert.equal(login.status(), 200)
      const {token} = await login.json()
      const headers = {Authorization:'Bearer ' + token}
      await context.addInitScript(value => localStorage.setItem('casal.token', value), token)
      const page = await context.newPage()
      page.setDefaultTimeout(9000)
      page.on('pageerror', e => errors.push(e.message))
      async function request(method, endpoint, data) {
        const response = await context.request.fetch(api + endpoint, {method,headers,data})
        assert.ok(response.ok(), await response.text())
        return response.json()
      }
      return {page,request, room:async () => (await request('GET','/api/house')).rooms.find(r => r.code === 'sala')}
    }
    const a = await profile('ele', 390), b = await profile('ela', 1150)
    await a.request('POST','/api/pet/choose', {species:'gato',name:'Mingau'})
    for (const code of ['house_sofa','house_piso_madeira','house_piso_ceramica','house_parede_rosa'])
      await a.request('POST','/api/shop/buy',{code,quantity:1})
    const initial = await a.room()
    const sofa = {code:'house_sofa',col:1,row:1,dir:0}
    await a.request('PUT','/api/house/room/sala/layout',{revision:initial.revision,items:[sofa]})
    execFileSync(python, ['-c', [
      'from app.db import SessionLocal',
      'from app.models import Room, HouseMess',
      'with SessionLocal() as db:',
      '    room = db.query(Room).filter_by(code="sala").one()',
      '    db.add(HouseMess(room_id=room.id, col=7, row=5, kind="fur"))',
      '    db.add(HouseMess(room_id=room.id, col=3, row=5, kind="crumbs"))',
      '    db.add(HouseMess(room_id=room.id, col=6, row=3, kind="puddle"))',
      '    db.commit()',
    ].join('\n')], {cwd:backend,env,windowsHide:true})
    for (const {page} of [a,b]) await page.goto(url + '/casa')
    const openEditor = page => page.getByRole('button',{name:'Reformar',exact:true}).click()
    const grid = page => page.getByRole('group',{name:'Grade de Sala'})
    const undo = page => page.getByRole('button',{name:/Desfazer/})
    async function area(page, first, last) {
      await grid(page).scrollIntoViewIfNeeded()
      const box = await grid(page).boundingBox()
      const coords = ([col,row]) => [box.x + (col+.5)*box.width/10, box.y + (row+.5)*box.height/8]
      await page.mouse.move(...coords(first))
      await page.mouse.down()
      await page.mouse.move(...coords(last), {steps:3})
      await page.mouse.up()
    }
    async function screenshot(page, name) {
      if (!process.env.HOUSE_SCREENSHOT_DIR) return
      await mkdir(process.env.HOUSE_SCREENSHOT_DIR, {recursive:true})
      await page.screenshot({path:path.join(process.env.HOUSE_SCREENSHOT_DIR, name + '.png')})
    }
    async function scenePoint(page, col, row, flat = false) {
      const surface = page.locator(flat ? '.lot-holder' : '.world-drawing')
      await surface.scrollIntoViewIfNeeded()
      return surface.evaluate(async (el, {room,col,row,flat}) => {
        const x = room.x + col + .5, z = room.y + row + .5
        const rect = el.getBoundingClientRect()
        if (!flat) {
          const {createLotCamera} = await import('/src/world/lotCamera.js')
          const view = createLotCamera()
          view.resize(rect.width,rect.height)
          view.frame(room,{cols:32,rows:32})
          const point = view.camera.position.clone().set(x,0,z).project(view.camera)
          return [rect.left+(point.x+1)*rect.width/2, rect.top+(1-point.y)*rect.height/2]
        }
        const {project} = await import('/src/render/iso.js')
        const {lotMetrics} = await import('/src/render/houseLotRender.js')
        const metrics = lotMetrics({cols:32,rows:32})
        const [px,py] = project(x,z,0,metrics.origin)
        const canvas = el.querySelector('canvas').getBoundingClientRect()
        return [canvas.left+px*canvas.width/metrics.width, canvas.top+py*canvas.height/metrics.height]
      }, {room:initial,col,row,flat})
    }
    async function cancelWithSecondFinger(page, [x,y]) {
      const cdp = await page.context().newCDPSession(page)
      try {
        const first = {x,y,id:1}
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first]})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first,{x:x+16,y:y+16,id:2}]})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      } finally {
        await cdp.detach()
      }
    }
    await openEditor(a.page)
    await openEditor(b.page)
    await a.page.getByRole('button',{name:'Ladrilho',exact:true}).click()
    await a.page.getByRole('button',{name:'Retângulo'}).click()
    // Arrastar no 3D a partir do piso debaixo do sofá, com o mesmo contrato
    // que a vista de precisão. Uma única ação de desfazer reverte o gesto.
    const from = await scenePoint(a.page,1,1)
    const to = await scenePoint(a.page,4,3)
    await a.page.mouse.move(...from)
    await a.page.mouse.down()
    await a.page.mouse.move(...to,{steps:4})
    await a.page.mouse.up()
    await a.page.getByText('12 / 80 quadrados').waitFor()
    await screenshot(a.page,'pintura-3d-celular')
    await undo(a.page).click()
    await a.page.getByText('0 / 80 quadrados').waitFor()
    await cancelWithSecondFinger(a.page,await scenePoint(a.page,4,3))
    await a.page.getByText('0 / 80 quadrados').waitFor()
    assert.ok(await undo(a.page).isDisabled())
    await a.page.getByText('Desenhar na vista superior').click()
    await area(a.page,[1,1],[4,3])
    await a.page.getByText('12 / 80 quadrados').waitFor()
    assert.deepEqual((await b.room()).tiles, [])
    await undo(a.page).click()
    await a.page.getByText('0 / 80 quadrados').waitFor()
    assert.ok(await undo(a.page).isDisabled())
    await area(a.page,[1,1],[4,3])
    await a.page.getByText('12 / 80 quadrados').waitFor()
    await screenshot(a.page,'reforma-celular')
    await a.page.getByRole('button',{name:'Salvar para nós dois'}).click()
    await a.page.getByText('Decoração de Sala salva.').waitFor()
    const saved = await b.room()
    assert.equal(saved.tiles.length, 12)
    assert.ok(saved.tiles.every(t => t.material === 'ladrilho'))
    assert.deepEqual(saved.items.map(({code,col,row,dir}) => ({code,col,row,dir})), [sofa])
    // A versão antiga do segundo perfil fica protegida via WebSocket ou 409.
    const saveB = b.page.getByRole('button',{name:'Salvar para nós dois'})
    await b.page.getByText(/Cancele para carregar a nova versão/).waitFor()
    assert.ok(await saveB.isDisabled())
    assert.equal((await b.room()).revision, saved.revision)
    await b.page.getByRole('button',{name:'Cancelar',exact:true}).click()
    await b.page.reload()
    await openEditor(b.page)
    await b.page.getByText('12 / 80 quadrados').waitFor()
    await b.page.getByText('Desenhar na vista superior').click()
    const first = grid(b.page).getByRole('button',{name:'Coluna 2, linha 2, Ladrilho',exact:true})
    await b.page.getByRole('button',{name:'Borracha'}).click()
    await first.focus()
    await first.press('Space')
    await b.page.getByText('11 / 80 quadrados').waitFor()
    await undo(b.page).click()
    await b.page.getByText('12 / 80 quadrados').waitFor()
    await screenshot(b.page,'reforma-desktop')
    await b.page.getByRole('button',{name:'Ambiente',exact:true}).click()
    await b.page.getByRole('button',{name:'Cerâmica',exact:true}).click()
    await b.page.getByRole('button',{name:'Cancelar',exact:true}).click()
    assert.equal((await b.room()).floor, saved.floor)
    await b.page.mouse.click(...await scenePoint(b.page,6,3))
    await b.page.getByText('Tudo limpo por aqui.').waitFor()
    assert.equal((await a.room()).mess.length, 2)
    await b.page.getByRole('button',{name:'Ver planta',exact:true}).click()
    await openEditor(b.page)
    await b.page.getByRole('button',{name:'Móveis',exact:true}).click()
    const cdp = await b.page.context().newCDPSession(b.page)
    try {
      const [x,y] = await scenePoint(b.page,2,1,true)
      const [endX,endY] = await scenePoint(b.page,4,2,true)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:endX,y:endY,id:1}]})
      const objects = b.page.getByRole('combobox',{name:'Objetos neste cômodo'})
      assert.match(await objects.locator('option:checked').innerText(),/coluna 4, linha 3/)
      await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
      assert.match(await objects.locator('option:checked').innerText(),/coluna 2, linha 2/)
      assert.ok(await undo(b.page).isDisabled())
    } finally { await cdp.detach() }
    await b.page.getByRole('button',{name:'Pavimentar',exact:true}).click()
    const floorCell = await scenePoint(b.page,2,1,true)
    await b.page.mouse.click(...floorCell)
    await undo(b.page).click()
    await b.page.getByText('12 / 80 quadrados').waitFor()
    await b.page.getByRole('button',{name:'Cancelar',exact:true}).click()
    const dirt = await scenePoint(b.page,3,5,true)
    await b.page.mouse.click(...dirt)
    await b.page.getByText('Tudo limpo por aqui.').waitFor()
    const [remainingMess] = (await a.room()).mess
    const cleanPath = '/api/pet/mess/' + remainingMess.id + '/clean'
    await b.page.route('**' + cleanPath, async route => {
      await a.request('POST', cleanPath)
      await route.continue()
    })
    await b.page.getByText('Cômodos · Sala',{exact:true}).click()
    await b.page.getByRole('button',{name:/Limpar sujeira/}).click()
    await b.page.getByText('Essa sujeira já foi limpa.').waitFor()
    assert.deepEqual((await a.room()).mess, [])
    assert.equal((await a.room()).tiles.length, 12)

    await openEditor(a.page)
    await a.page.getByRole('button',{name:'Divisórias',exact:true}).click()
    await a.page.mouse.move(...await scenePoint(a.page,2,1))
    await a.page.mouse.down()
    await a.page.mouse.move(...await scenePoint(a.page,2,3),{steps:3})
    await a.page.mouse.up()
    await a.page.getByText(/divisória na coluna 3, linha 2 corta um móvel/).waitFor()
    await undo(a.page).click()
    await a.page.getByText('Desenhar na vista superior').click()
    const saveA = a.page.getByRole('button',{name:'Salvar para nós dois'})
    await area(a.page,[5,0],[5,7])
    assert.equal(await a.page.locator('.construction-label span').innerText(), '8 segmentos')
    await a.page.getByText(/coluna 6, linha 1 ficaria sem acesso/).waitFor()
    assert.ok(await saveA.isDisabled())
    assert.deepEqual((await a.room()).partitions, [])
    const segment = (col,row) => grid(a.page).getByRole('button',{name:new RegExp('^Coluna '+(col+1)+', linha '+(row+1)+',')})
    await a.page.getByRole('button',{name:'Porta',exact:true}).click()
    await segment(5,4).press('Enter')
    assert.ok(await saveA.isEnabled())
    await a.page.getByRole('button',{name:'Janela',exact:true}).click()
    await a.page.getByRole('button',{name:'Meia altura',exact:true}).click()
    await segment(5,5).press('Enter')
    await a.page.getByRole('button',{name:'Remover',exact:true}).click()
    await segment(5,2).press('Enter')
    await a.page.getByText('7 segmentos').waitFor()
    await undo(a.page).click()
    await a.page.getByText('8 segmentos').waitFor()
    await a.page.getByRole('button',{name:'Girar traçado, direção vertical'}).click()
    await a.page.getByRole('button',{name:'Parede',exact:true}).click()
    await segment(5,3).press('Enter')
    await a.page.getByText('9 segmentos').waitFor()
    await screenshot(a.page,'divisorias-celular')
    await saveA.click()
    await a.page.getByText('Decoração de Sala salva.').waitFor()
    const remodeled = await b.room()
    assert.equal(remodeled.partitions.length, 9)
    assert.ok(remodeled.partitions.some(p => p.kind==='door' && p.row===4))
    assert.ok(remodeled.partitions.some(p => p.kind==='window' && p.height==='half'))
    assert.ok(remodeled.partitions.some(p => p.axis==='h' && p.height==='half'))
    assert.deepEqual(remodeled.tiles,saved.tiles)
    await b.page.reload()
    await openEditor(b.page)
    await b.page.getByRole('button',{name:'Divisórias',exact:true}).click()
    await b.page.getByText('9 segmentos').waitFor()
    await b.page.getByText('Desenhar na vista superior').click()
    await b.page.getByRole('button',{name:'Paredes em corte',exact:true}).click()
    await screenshot(b.page,'divisorias-desktop')
    await b.page.getByRole('button',{name:'Remover',exact:true}).click()
    await b.page.getByRole('button',{name:'Ver planta',exact:true}).click()
    await b.page.mouse.move(...await scenePoint(b.page,5,0,true))
    await b.page.mouse.down()
    await b.page.mouse.move(...await scenePoint(b.page,5,7,true),{steps:4})
    await b.page.mouse.up()
    await b.page.getByText('1 segmento',{exact:true}).waitFor()
    await b.page.getByRole('button',{name:'Cancelar',exact:true}).click()
    assert.equal((await a.room()).partitions.length,9)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await vite?.close()
    await server.close()
    await rm(temp, {recursive:true, force:true, maxRetries:4})
  }
})
