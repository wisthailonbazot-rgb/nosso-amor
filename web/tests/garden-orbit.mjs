import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'

const quarter=Math.PI/2
const signed=angle=>Math.atan2(Math.sin(angle),Math.cos(angle))

// Exercise the real gesture handlers and read the camera used for the WebGL frame.
export async function checkGardenTurns(page,canvas,touch){
  const r=await canvas.boundingBox()
  const dir=process.env.GARDEN_ORBIT_SHOTS
  if(dir)await mkdir(dir,{recursive:true})
  async function capture(label){
    const png=await canvas.screenshot(dir?{path:join(dir,label+'.png')}:{})
    return page.evaluate(async data=>{
      const img=new Image()
      img.src='data:image/png;base64,'+data
      await img.decode()
      const small=document.createElement('canvas')
      small.width=64;small.height=48
      const ctx=small.getContext('2d')
      ctx.imageSmoothingQuality='high'
      ctx.drawImage(img,0,0,64,48)
      return [...ctx.getImageData(0,0,64,48).data]
    },png.toString('base64'))
  }
  const difference=(a,b)=>a.reduce((sum,n,i)=>sum+Math.abs(n-b[i]),0)/(a.length*.75)
  function pose(){
    return page.evaluate(()=>{
      const head=renderScene.getObjectByName('cabeca')
      let actor=head
      while(actor.parent!==renderScene)actor=actor.parent
      const p=head.getWorldPosition(head.position.clone()).project(renderCamera)
      return {...orbitTest.sample(),bodyYaw:actor.rotation.y,head:[p.x,p.y]}
    })
  }
  const start=await pose()
  for(const mode of ['inteiro','perto']){
    if(mode==='perto'){
      await page.getByRole('button',{name:'Ver de perto'}).click()
      await page.waitForFunction(()=>renderCamera.position.length()<3)
    }
    const initial=await pose()
    // Click/drag the background away from the animal. Start each stroke on the
    // same side so neither recapture nor the canvas edge limits total rotation.
    async function drag(dx){
      const x=r.x+(dx>=0?12:r.width-12),y=r.y+9
      if(mode==='inteiro'){
        const send=(type,points)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:points})
        await send('touchStart',[{x,y,id:0}])
        await send('touchMove',[{x:x+dx,y,id:0}])
        await send('touchEnd',[])
      }else{
        await page.mouse.move(x,y);await page.mouse.down()
        await page.mouse.move(x+dx,y,{steps:2});await page.mouse.up()
      }
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    }
    const align=Math.round(signed(initial.yaw-initial.bodyYaw)/.012)
    if(Math.abs(align)>5)await drag(align)
    const front=await pose()
    const first=await capture(mode+'-0')
    let previous=front,travel=0
    for(let step=1;step<=8;step++){
      // Cumulative rounding avoids a systematic error at the end of a lap.
      const dx=Math.round(step*quarter/.012)-Math.round((step-1)*quarter/.012)
      await drag(dx)
      const current=await pose(),delta=signed(current.yaw-previous.yaw)
      assert.ok(Math.abs(delta+quarter)<.025,mode+' salto no quarto de volta '+step+': '+delta)
      travel+=delta
      assert.ok(current.head.every(n=>Math.abs(n)<.93),mode+' perdeu o animal')
      if(mode==='inteiro')assert.ok(Math.abs(current.pitch-front.pitch)<.01)
      else assert.ok(Math.abs(current.pitch-previous.pitch)<.36,'elevação progressiva na vista traseira')
      if(step<=4 || step===8){
        const frame=await capture(mode+'-'+step*90)
        if(step===2){
          assert.ok(Math.cos(current.yaw-current.bodyYaw)<-.98,'vista de costas')
          assert.ok(difference(first,frame)>8,mode+' precisa mostrar a vista oposta')
        }
        if(step%4===0){
          assert.ok(Math.cos(current.yaw-current.bodyYaw)>.98,'vista de frente')
          const drift=difference(first,frame)
          assert.ok(drift<4,mode+' diferença visual após a volta: '+drift)
          assert.ok(Math.hypot(...current.position.map((n,i)=>n-front.position[i]))<.055)
        }
      }
      previous=current
    }
    assert.ok(Math.abs(travel+4*Math.PI)<.025)
    if(Math.abs(align)>5)await drag(-align)
  }
  await page.getByRole('button',{name:'Ver corpo inteiro'}).click()
  await page.waitForFunction(()=>renderCamera.position.length()>3)
  assert.ok(Math.abs(signed((await pose()).yaw-start.yaw))<.025,'trocar de lente deve conservar a orientação')
}
