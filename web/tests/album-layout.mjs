import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {albumServer} from './album-server.mjs'

const pages=['Uma tarde na serra','A trilha de volta','O café da manhã','Uma carta guardada'].map((title,i)=>({
  key:'memoria-'+i, revision:1, title, day:'2026-12-01', owner_id:1, is_owner:true,
  shared:false, strokes:[], photos:[{id:'serra',url:'/cenarios/jardim-serra.webp'}],
  body:'Subimos a trilha depois do almoço. Lá em cima, sentamos na grama para ver as nuvens atravessarem o vale.\n\n'+
    'Guardamos esta foto para lembrar da luz daquela tarde e da conversa no caminho de volta. '.repeat(5)
}))

async function expectSpread(page,first){
  const leaves=['.ab-left','.ab-right'].map(side=>page.locator(side+':not([inert]) .ab-paper'))
  for(const [offset,leaf] of leaves.entries()){
    const n=first+offset
    await leaf.getByRole('heading',{name:pages[n-1].title,exact:true}).waitFor()
    assert.equal(await leaf.getAttribute('aria-label'),'Página '+n)
  }
  const [left,right]=await Promise.all(leaves.map(leaf=>leaf.boundingBox()))
  assert.ok(left.x+left.width<=right.x+5,'Folhas lado a lado')
  assert.ok(Math.abs(left.y-right.y)<5,'Folhas na mesma linha')
  assert.ok(left.x>=0 && right.x+right.width<=page.viewportSize().width,'As duas folhas cabem na tela')
  return [left,right]
}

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
    const paper=page.locator('.ab-left .ab-paper')
    const [bounds,right]=await expectSpread(page,1)
    await page.locator('.ab-open:not(.ab-moving-cover)').waitFor()
    await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.querySelectorAll('.ab-leaf img')].map(i=>i.decode()))})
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
        assert.ok([bounds,right].every(r=>r.width>160 && r.height>r.width))
        assert.ok(bodyFont>=14)
        assert.ok(await page.locator('.ab-right .ab-paper p').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=14))
        assert.ok(bounds.x>=0 && bounds.x+bounds.width<=360)
        const button=name=>page.getByRole('button',{name,exact:true})
        const next=button('Próxima')
        const edit=button('Editar página 1')
        for(const target of [button('Capa'),next,edit]){
          const box=await target.boundingBox()
          assert.ok(box && box.height>=44 && box.width>=44)
        }
        const sharing=page.locator('details').filter({has:page.getByText('Compartilhamento',{exact:true})})
        const summary=sharing.locator('summary')
        assert.equal(await sharing.evaluate(el=>el.open),false)
        assert.equal(await button('Compartilhar').count(),0)
        const content=paper.locator('.ab-paper-content')
        const r=await content.boundingBox()
        const touch=(type,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:y==null?[]:[{x:r.x+r.width/2,y,id:1}]})
        await touch('touchStart',r.y+r.height-12)
        for(let dy=30;dy<=150;dy+=30) await touch('touchMove',r.y+r.height-12-dy)
        await touch('touchEnd')
        await page.waitForFunction(()=>document.querySelector('.ab-left .ab-paper-content').scrollTop>0)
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
        await summary.tap()
        for(const n of [1,2]){
          await page.getByRole('group',{name:'Acesso à página '+n}).getByRole('button',{name:'Compartilhar',exact:true}).waitFor()
        }
        await next.tap()
        await expectSpread(page,3)
        assert.equal(await sharing.evaluate(el=>el.open),false)
        assert.equal(await button('Compartilhar').count(),0)
        await summary.tap()
        const groups=sharing.getByRole('group')
        assert.deepEqual(await groups.evaluateAll(els=>els.map(el=>el.getAttribute('aria-label'))),
          ['Acesso à página 3','Acesso à página 4'])
        await summary.tap()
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
        await expectSpread(page,3)
        await page.setViewportSize({width:360,height:780})
        await expectSpread(page,3)
        await next.tap()
        await button('Escrever na página 5').tap()
        await modal.getByRole('heading',{name:'Nova página'}).waitFor()
        await button('Fechar editor').tap()
        assert.ok(await next.isDisabled())
        await button('Anterior').tap()
        await expectSpread(page,3)
        await page.locator('.ab-scene').press('ArrowLeft')
        await expectSpread(page,1)
        await button('Capa').tap()
        await cover.waitFor()
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360)
        await button('Mural').tap()
        await page.waitForFunction(original=>document.querySelector('meta[name=viewport]').content===original,originalViewport)
      }else{
        assert.ok([bounds,right].every(r=>r.width>=345 && r.width<=365))
        assert.equal(await page.locator('.ab-page-nav').count(),0)
        const scene=page.locator('.ab-scene')
        await scene.press('ArrowRight')
        await expectSpread(page,3)
        await scene.press('ArrowLeft')
        await expectSpread(page,1)
      }
    }
    assert.deepEqual(uncaught,[])
    await ctx.close()
  }
})
