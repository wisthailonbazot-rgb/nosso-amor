import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {albumServer} from './album-server.mjs'

const pages=['Uma tarde na serra','A trilha de volta'].map((title,i)=>({
  key:'memoria-'+i, revision:1, title, day:'2026-12-01', owner_id:1, is_owner:true,
  shared:false, strokes:[], photos:[{id:'serra',url:'/cenarios/jardim-serra.webp'}],
  body:'Subimos a trilha depois do almoço. Lá em cima, sentamos na grama para ver as nuvens atravessarem o vale.\n\n'+
    'Guardamos esta foto para lembrar da luz daquela tarde e da conversa no caminho de volta. '.repeat(5)
}))

test('Leitura do álbum em /momentos no S24 e no desktop',async t=>{
  const url=await albumServer(t,undefined,['index.html'])
  const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{})
  t.after(()=>browser.close())
  for(const mobile of [true,false]){
    const ctx=await browser.newContext({viewport:mobile?{width:360,height:780}:{width:1440,height:900},
      isMobile:mobile,hasTouch:mobile,deviceScaleFactor:mobile?3:1,reducedMotion:'reduce',serviceWorkers:'block'})
    await ctx.addInitScript(()=>localStorage.setItem('casal.token','layout-test'))
    const page=await ctx.newPage()
    await page.route('**/api/**',route=>{
      const path=new URL(route.request().url()).pathname
      const json=path==='/api/me'?{user:{id:1},couple:{name:'Nosso lugar'}}:
        path==='/api/couple/album'?{pages}:pages.find(p=>path==='/api/couple/album/'+p.key) || {items:[],unread:0}
      return route.fulfill({json})
    })
    const cdp=await ctx.newCDPSession(page)
    if(mobile) await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:24,bottom:20,left:0,right:0}})
    const uncaught=[]
    page.on('pageerror',err=>uncaught.push(err.message))
    const response=await page.goto(url+'momentos')
    const originalViewport=await page.evaluate(html=>new DOMParser().parseFromString(html,'text/html').querySelector('meta[name=viewport]').content,await response.text())
    const cover=page.getByRole('button',{name:'Abrir a capa do álbum'})
    await cover.waitFor({timeout:30000}).catch(async err=>{throw new Error([err.message, ...uncaught, await page.locator('body').innerText()].join('\n'))})
    await cover.press('Enter')
    const paper=page.locator('.ab-right .ab-paper')
    await paper.getByRole('heading',{name:pages[0].title}).waitFor()
    await page.locator('.ab-open:not(.ab-moving-cover)').waitFor()
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.querySelectorAll('.ab-right img')].map(i=>i.decode()))})
    const bounds=await paper.boundingBox()
    const bodyFont=await paper.locator('p').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
    const name=mobile?'s24':'desktop'
    console.log(name,JSON.stringify(bounds),'texto',bodyFont)
    const out=process.env.ALBUM_SHOTS
    if(out){
      await mkdir(out,{recursive:true})
      await page.screenshot({path:join(out,name+'-'+(process.env.ALBUM_BEFORE?'antes':'depois')+'.png')})
    }
    if(!process.env.ALBUM_BEFORE){
      if(mobile){
        assert.ok(bounds.width>=320 && bounds.height>=400)
        assert.ok(bodyFont>=18)
        assert.ok(bounds.x>=0 && bounds.x+bounds.width<=360)
        assert.equal(await page.locator('.ab-left').count(),0)
        const button=name=>page.getByRole('button',{name,exact:true})
        const next=button('Próxima')
        const edit=button('Editar página 1')
        for(const target of [button('Capa'),next,edit]){
          const box=await target.boundingBox()
          assert.ok(box && box.height>=44 && box.width>=44)
        }
        const content=paper.locator('.ab-paper-content')
        const r=await content.boundingBox()
        const touch=(type,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y==null?[]:[{x:r.x+r.width/2,y,id:1}]})
        await touch('touchStart',r.y+r.height-12)
        for(let dy=30;dy<=150;dy+=30) await touch('touchMove',r.y+r.height-12-dy)
        await touch('touchEnd')
        await page.waitForFunction(()=>document.querySelector('.ab-right .ab-paper-content').scrollTop>0)
        assert.equal(await page.locator('dialog[open]').count(),0)
        await content.evaluate(el=>el.scrollTo(0,0))
        await button('Ampliar foto 1 da página 1').tap()
        await button('Fechar foto').tap()
        await edit.tap()
        const modal=page.locator('.ab-editor[open]')
        await modal.waitFor()
        const dialog=await modal.boundingBox()
        assert.ok(dialog.y>=24 && dialog.y+dialog.height<=760)
        await button('Fechar editor').tap()
        await next.tap()
        await button('Editar página 2').waitFor()
        assert.equal(await page.getByRole('group',{name:'Acesso à página 1'}).count(),0)
        await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5})
        async function pinch(start,end){
          for(let step=0;step<=10;step++){
            const d=start+(end-start)*step/10
            await cdp.send('Input.dispatchTouchEvent',{type:step?'touchMove':'touchStart',
              touchPoints:[{id:1,x:180-d,y:390},{id:2,x:180+d,y:390}]})
          }
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        }
        await pinch(30,85)
        await page.waitForFunction(()=>visualViewport.scale>1.15,null,{timeout:4000})
        await pinch(120,20)
        await page.waitForFunction(()=>visualViewport.scale<=1.01,null,{timeout:4000})
        await page.setViewportSize({width:780,height:360})
        await page.locator('.ab-left').getByRole('heading',{name:pages[1].title}).waitFor()
        await page.setViewportSize({width:360,height:780})
        await paper.getByRole('heading',{name:pages[1].title}).waitFor()
        await next.tap()
        await button('Escrever na página 3').tap()
        await modal.getByRole('heading',{name:'Nova página'}).waitFor()
        await button('Fechar editor').tap()
        assert.ok(await next.isDisabled())
        await button('Anterior').tap()
        await button('Editar página 2').waitFor()
        await page.locator('.ab-scene').press('ArrowLeft')
        await edit.waitFor()
        await button('Capa').tap()
        await cover.waitFor()
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360)
        await button('Mural').tap()
        await page.waitForFunction(original=>document.querySelector('meta[name=viewport]').content===original,originalViewport)
      }else{
        const left=await page.locator('.ab-left').boundingBox()
        assert.ok(left && left.x+left.width<=bounds.x+5)
        assert.ok(bounds.width>=345 && bounds.width<=365)
        assert.equal(await page.locator('.ab-page-nav').count(),0)
        const scene=page.locator('.ab-scene')
        await scene.press('ArrowRight')
        await page.locator('.ab-left').getByRole('button',{name:'Ampliar foto 1 da página 2'}).waitFor()
        assert.equal(await paper.getAttribute('aria-label'),'Página 3')
        await scene.press('ArrowLeft')
        await paper.getByRole('button',{name:'Ampliar foto 1 da página 1'}).waitFor()
      }
    }
    assert.deepEqual(uncaught,[])
    await ctx.close()
  }
})
