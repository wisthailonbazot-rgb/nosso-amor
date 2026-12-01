import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {chromium} from 'playwright'
import {createServer} from 'vite'
import {startApi} from './disposable-api.mjs'

test('ações da casa, da loja e da batalha naval pelos nomes acessíveis', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'casal-telas-'))
  const api = await startApi(dir)
  let vite, browser
  try {
    vite = await createServer({logLevel:'error', cacheDir:join(dir,'vite'), server:{
      host:'127.0.0.1', port:0, proxy:{'/api':api.api, '/ws':{target:api.api, ws:true}},
    }})
    await vite.listen()
    browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader']})
    const context = await browser.newContext({baseURL:vite.resolvedUrls.local[0], viewport:{width:390,height:844}})
    const login = await context.request.post('/api/auth/login', {data:{slug:'ele',password:'teste-ele'}})
    assert.equal(login.status(), 200)
    await context.addInitScript(token => localStorage.setItem('casal.token',token), (await login.json()).token)
    const page = await context.newPage()
    const button = name => page.getByRole('button', {name, exact:true})
    await t.test('alternar entre o quintal e a planta pelo teclado', async () => {
      await page.goto('/casa')
      await button('Ver planta').press('Enter')
      await button('Explorar a casa').press('Enter')
      await button('Ver planta').waitFor()
    })
    await t.test('examinar um móvel e ler o espaço que ocupa', async () => {
      await page.goto('/loja?tab=house')
      const item = page.getByRole('button',{name:/^Examinar /}).first()
      const name = (await item.getAttribute('aria-label')).slice('Examinar '.length)
      await item.press('Enter')
      const dialog = page.getByRole('dialog',{name,exact:true})
      await dialog.getByText(/^Ocupa \d+ × \d+ quadrados no piso$/).waitFor()
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      assert.equal(await item.evaluate(el => el === document.activeElement), true)
    })
    await t.test('posicionar a frota com as instruções da partida', async () => {
      await page.goto('/jogos/naval')
      await button('Abrir partida').click()
      await page.getByText(/^Posicione os navios de [\d, ]+ casas\. Só você vê onde eles estão\.$/).waitFor()
      await button('Posicionar').click()
      assert.equal(await button('Confirmar').isEnabled(), true)
    })
  } finally {
    await browser?.close()
    await vite?.close()
    await api.close()
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150})
  }
})
