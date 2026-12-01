// node --test tests/house-pet-mobile-build.mjs
// Auditoria do bundle de produção. HOUSE_SCREENSHOT_DIR guarda as capturas.
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {chromium,webkit} from 'playwright'
import {build,preview} from 'vite'
import {startApi} from './disposable-api.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const captures = process.env.HOUSE_SCREENSHOT_DIR

async function reachableByTab(page, target) {
  await target.waitFor({state:'visible'})
  for (let i=0; i<100; i++) {
    if (await target.evaluate(el => el === document.activeElement)) return true
    await page.keyboard.press('Tab')
  }
  return false
}

async function tabTo(page, target) {
  assert.ok(await reachableByTab(page,target),'Controle fora da sequência de Tab: '+await target.innerText())
}

async function withinWidth(page,width) {
  const widths = await page.evaluate(() => [document.documentElement,document.querySelector('.app-main')]
    .map(el => [el.clientWidth,el.scrollWidth]))
  for (const [client,scroll] of widths) assert.ok(scroll<=client+1, 'Rolagem horizontal: '+JSON.stringify(widths))
  assert.equal(widths[0][0],width)
}

async function hitTest(locator) {
  return locator.evaluate(el => {
    const b = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
  })
}

test('casa e pet no build móvel, com teclado e sem Web Audio', {timeout:240000}, async t => {
  const directory = await mkdtemp(path.join(tmpdir(),'casal-mobile-build-'))
  const outDir = path.join(directory,'dist')
  try {
    await build({root,logLevel:'error',build:{outDir}})
    for (const [name,engine] of [['chrome',chromium],['webkit',webkit]]) {
      const browser = await engine.launch(name==='chrome' ? {channel:'chrome'} : {})
      try {
        for (const width of [320,390]) await t.test(name+' · '+width+' px', async () => {
          const dbDir = path.join(directory,name+'-'+width)
          await mkdir(dbDir)
          const backend = await startApi(dbDir)
          let app,context
          try {
            app = await preview({root,logLevel:'error',build:{outDir},preview:{host:'127.0.0.1',port:0,
              proxy:{'/api':backend.api,'/ws':{target:backend.api,ws:true}}}})
            const baseURL = 'http://127.0.0.1:' + app.httpServer.address().port
            context = await browser.newContext({baseURL,viewport:{width,height:width===320?640:844},
              hasTouch:true,isMobile:true,serviceWorkers:'block'})
            const login = await context.request.post('/api/auth/login',{data:{slug:'ele',password:'teste-ele'}})
            assert.ok(login.ok())
            const {token} = await login.json(), headers = {Authorization:'Bearer '+token}
            const choose = await context.request.post('/api/pet/choose',{headers,data:{species:'gato',name:'Mingau'}})
            assert.ok(choose.ok())
            const snack = await context.request.post('/api/shop/buy',{headers,data:{code:'pet_petisco',quantity:1}})
            assert.ok(snack.ok())
            const sala = async () => (await (await context.request.get('/api/house',{headers})).json()).rooms.find(r => r.code==='sala')
            await context.addInitScript(value => {
              localStorage.setItem('casal.token',value)
              for (const key of ['AudioContext','webkitAudioContext']) Object.defineProperty(window,key,{value:undefined})
            },token)
            const page = await context.newPage(), errors = []
            page.setDefaultTimeout(9000)
            page.on('pageerror',e => errors.push(e.message))
            const button = label => page.getByRole('button',{name:label,exact:true})
            async function capture(screen) {
              if (!captures) return
              await mkdir(captures,{recursive:true})
              await page.screenshot({path:path.join(captures,`${screen}-${name}-${width}.png`)})
            }
            await page.goto('/casa')
            const initial = await sala()
            const edit = button('Reformar'), save = button('Salvar para nós dois'), cancel = button('Cancelar')
            await tabTo(page,edit)
            await page.keyboard.press('Enter')
            assert.ok(await button('Pavimentar').evaluate(el => el===document.activeElement))
            await tabTo(page,button('Grama'))
            assert.ok(await hitTest(button('Grama')),'Amostra fora da faixa visível ao receber foco')
            const summary = page.locator('.construction-plan summary')
            await tabTo(page,summary)
            await page.keyboard.press('Enter')
            const cell = page.getByRole('button',{name:/^Coluna 1, linha 1,/})
            await cell.hover()
            await page.mouse.down()
            await page.getByText('1 / 80 quadrados').waitFor()
            await page.keyboard.press('Escape')
            await page.mouse.up()
            await page.getByText('0 / 80 quadrados').waitFor()
            assert.ok(await page.getByRole('button',{name:/Desfazer/}).isDisabled())
            await summary.focus()
            await page.keyboard.press('Tab')
            await page.keyboard.press('ArrowRight')
            await page.keyboard.press('Space')
            await page.getByText('1 / 80 quadrados').waitFor()
            await withinWidth(page,width)
            await tabTo(page,cancel)
            assert.ok(await hitTest(cancel),'Cancelar coberto ao receber foco')
            await page.keyboard.press('Enter')
            await edit.waitFor()
            assert.ok(await edit.evaluate(el => el===document.activeElement))
            assert.equal((await sala()).revision,initial.revision)
            await edit.tap()
            await summary.tap()
            await page.getByRole('button',{name:/^Coluna 2, linha 1,/}).tap()
            await page.getByText('1 / 80 quadrados').waitFor()
            await tabTo(page,save)
            assert.ok(await hitTest(save),'Salvar coberto ao receber foco')
            await capture('casa')
            await page.keyboard.press('Enter')
            await page.getByText('Decoração de Sala salva.').waitFor()
            assert.ok(await edit.evaluate(el => el===document.activeElement))
            assert.deepEqual((await sala()).tiles,[{col:1,row:0,material:'saibro'}])
            const skippedLinks = []
            async function follow(link) {
              if (await reachableByTab(page,link)) await page.keyboard.press('Enter')
              else {
                skippedLinks.push(await link.innerText())
                await link.tap()
              }
            }
            await follow(page.getByRole('link',{name:'Bichinho',exact:true}))
            await page.waitForURL('**/pet')
            const care = page.getByRole('group',{name:'Cuidados do bichinho'})
            const cuddle = care.getByRole('button',{name:'Carinho',exact:true})
            await tabTo(page,cuddle)
            await withinWidth(page,width)
            assert.ok(await hitTest(cuddle),'Carinho coberto ao receber foco')
            const response = page.waitForResponse(r => r.url().includes('/api/pet/cuddle') && r.request().method()==='POST')
            await page.keyboard.press('Space')
            assert.equal((await response).status(),200)
            await page.waitForFunction(() => document.querySelector('.pet-cuidados-compartilhados button')?.disabled)
            await capture('pet')
            const brush = care.getByRole('button',{name:'Escovar',exact:true})
            const brushed = page.waitForResponse(r => r.url().includes('/api/pet/brush') && r.request().method()==='POST')
            await brush.tap()
            assert.equal((await brushed).status(),200)
            const food = page.locator('.pet-items').getByRole('button',{name:/Petisco/})
            await tabTo(page,food)
            const fed = page.waitForResponse(r => r.url().includes('/api/pet/feed') && r.request().method()==='POST')
            await page.keyboard.press('Enter')
            assert.equal((await fed).status(),200)
            await follow(page.getByRole('link',{name:/^Mais/}))
            await follow(page.getByRole('link',{name:/Nossa casa/}))
            await edit.waitFor()
            assert.deepEqual(errors,[])
            assert.deepEqual(skippedLinks,[],'Links que exigiram toque para continuar o percurso')
          } finally {
            await context?.close()
            await app?.close()
            await backend.close()
          }
        })
      } finally { await browser.close() }
    }
  } finally { await rm(directory,{recursive:true,force:true,maxRetries:4}) }
})
