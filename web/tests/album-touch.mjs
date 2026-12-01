import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {albumServer} from './album-server.mjs'

test('Arrastar a capa e uma foto mantém o contato com a folha até soltar',async t=>{
  const url=await albumServer(t)
  const browser=await chromium.launch(process.platform==='win32'?{channel:'chrome'}:{})
  t.after(()=>browser.close())
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  const page=await ctx.newPage()
  await page.route('**/album-test.html',route=>route.fulfill({contentType:'text/html',body:
    '<meta name="viewport" content="width=device-width,initial-scale=1"><main></main><script type="module" src="/tests/album-touch.jsx"></script>'}))
  await page.goto(url+'album-test.html')
  const input=await ctx.newCDPSession(page)
  const touch=(type,x,y)=>input.send('Input.dispatchTouchEvent',{type,touchPoints:x==null?[]:[{x,y,id:1}]})
  const cover=page.locator('.ab-cover')
  await cover.waitFor()
  // A normal tap must reach the real cover without depending on a synthetic click.
  await cover.tap()
  await page.locator('.ab-open:not(.ab-moving-cover)').waitFor()
  const scene=page.locator('.ab-scene')
  await scene.focus()
  await page.keyboard.press('ArrowLeft')
  await cover.waitFor({state:'visible'})
  await page.waitForFunction(()=>!document.querySelector('.ab-open,.ab-moving-cover'))
  const r=await cover.boundingBox(),x=r.x+r.width*.85,y=r.y+r.height*.55
  await touch('touchStart',x,y)
  await touch('touchMove',x-r.width*.55,y)
  await page.waitForFunction(()=>parseFloat(document.querySelector('.ab-volume').style.getPropertyValue('--cover-angle'))<-.7)
  await touch('touchEnd')
  const photo=page.getByRole('button',{name:'Ampliar foto 1 da página 1'})
  await photo.waitFor()
  const image=await photo.boundingBox(),book=await page.locator('.ab-volume').boundingBox()
  const finger=image.x+image.width*.8,mid=image.y+image.height*.55
  await touch('touchStart',finger,mid)
  await touch('touchMove',finger-book.width*.29,mid)
  const strip=page.locator('.ab-slice').last()
  await strip.waitFor()
  const held=await strip.evaluate(el=>el.style.transform)
  await touch('touchMove',finger-book.width*.12,mid)
  await page.waitForFunction(old=>document.querySelector('.ab-slice:last-child')?.style.transform!==old,held)
  await touch('touchCancel')
  await photo.waitFor()
  assert.equal(await page.locator('dialog').count(),0)
  await touch('touchStart',finger,mid)
  await touch('touchMove',finger-book.width*.59,mid)
  await strip.waitFor()
  await touch('touchEnd')
  await page.getByRole('button',{name:'Ampliar foto 1 da página 2',exact:true}).waitFor()
  assert.equal(await page.locator('.ab-right article').getAttribute('aria-label'),'Página 2')
})
