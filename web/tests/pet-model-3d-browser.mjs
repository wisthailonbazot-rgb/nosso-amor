// Run from web: node tests/pet-model-3d-browser.mjs [output-directory] [--proofs] [--scene] [--motion-video] [--export-portraits]
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {readFile, mkdir, writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import {chromium} from 'playwright'

const web=fileURLToPath(new URL('../',import.meta.url))
const out=process.argv[2]
const exportPortraits=process.argv.includes('--export-portraits')
const server=createServer(async (req,res)=>{
  try {
    if (req.url==='/') {
      res.setHeader('content-type','text/html')
      res.end(`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#dde1dc;font:600 15px system-ui}canvas{display:block}aside{pointer-events:none;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(2,1fr);position:absolute;inset:0}aside span{color:#3b4843;padding:10px 16px;align-self:end}</style><canvas></canvas><aside></aside><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","@tweenjs/tween.js":"/node_modules/@tweenjs/tween.js/dist/tween.esm.js"}}</script>`)
      return
    }
    const pathname=new URL(req.url,'http://localhost').pathname
    if (pathname==='/modelos/pelagem/fibra-curta.webp') {
      res.setHeader('content-type','image/webp')
      res.end(await readFile(path.join(web,'public',pathname.slice(1))))
      return
    }
    const location=path.resolve(web,'.'+pathname)
    if (!location.startsWith(web) || !location.endsWith('.js')) { res.writeHead(404).end(); return }
    res.setHeader('content-type','text/javascript')
    res.end(await readFile(location))
  } catch {res.writeHead(404).end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let chrome
try {
  chrome=await chromium.launch({channel:'chrome',executablePath:process.env.CHROME_PATH || undefined,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await chrome.newPage({viewport:{width:1080,height:660},deviceScaleFactor:1})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',e=>{if(e.type()==='error' && !e.text().includes('404')) errors.push(e.text())})
  await page.goto('http://127.0.0.1:'+server.address().port)
  const report=await page.evaluate(async ()=>{
    const THREE=await import('three')
    const {createPetModel}=await import('/src/world/petModel3d.js')
    const canvas=document.querySelector('canvas')
    const r=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true})
    r.setSize(1080,660)
    r.setScissorTest(true)
    r.shadowMap.enabled=true
    r.shadowMap.type=THREE.PCFShadowMap
    r.toneMapping=THREE.ACESFilmicToneMapping
    const s=new THREE.Scene()
    s.background=new THREE.Color('#e1e6de')
    s.add(new THREE.HemisphereLight('#fff6e6','#a39b8c',1.6))
    const sun=new THREE.DirectionalLight('#fff0d7',2.3)
    sun.position.set(-2,3,2)
    sun.castShadow=true
    Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1,near:.1,far:8})
    sun.shadow.mapSize.set(1024,1024)
    sun.shadow.normalBias=.002
    sun.shadow.bias=-.0003
    s.add(sun)
    const rim=new THREE.DirectionalLight('#e4f2ff',1.15)
    rim.position.set(1,2,-3)
    s.add(rim)
    const plane=new THREE.Mesh(new THREE.PlaneGeometry(20,20),new THREE.MeshStandardMaterial({color:'#b8c4b5',roughness:1}))
    plane.rotation.x=-Math.PI/2
    plane.position.y=-.002
    plane.receiveShadow=true
    s.add(plane)
    const cam=new THREE.OrthographicCamera(-.63,.63,.578,-.578,.1,20)
    const species=['gato','cachorro','coelho','capivara','passaro','dragao']
    const labels=['Gato','Cachorro','Coelho','Capivara','Pássaro','Dragão']
    const pets=species.map((species,i)=>({species,stage:'adulto',id:i+1}))
    const models=pets.map(createPetModel)
    const slots=labels.map(t=>{
      const el=document.createElement('span')
      el.textContent=t
      document.querySelector('aside').append(el)
      return el
    })
    function draw(actions,time,reduced=false,side=false) {
      for (let i=0;i<6;i++) {
        const x=i%3*360,y=(1-Math.floor(i/3))*330
        r.setScissor(x,y,360,330)
        r.setViewport(x,y,360,330)
        const lift=['voar','planar'].includes(actions[i])?.31:0
        cam.position.set(side?2.8:1.9,(side?.8:1.22)+lift,side?.50:2.5)
        cam.lookAt(0,.32+lift,0)
        const m=models[i]
        m.update(pets[i],actions[i],time,.033,reduced)
        s.add(m.root)
        r.render(s,cam)
        s.remove(m.root)
        slots[i].textContent=labels[i]+(actions[i]==='parado'?'':' · '+actions[i])
      }
    }
    function hashCells() {
      const gl=r.getContext()
      return models.map((_,i)=>{
        const pixels=new Uint8Array(300*260*4)
        gl.readPixels(i%3*360+30,(1-Math.floor(i/3))*330+35,300,260,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
        let hash=0
        for(let n=0;n<pixels.length;n+=4) hash=Math.imul(31,hash)+pixels[n]|0
        return hash
      })
    }
    window.gallery={draw,hashCells,models,pets,renderer:r,scene:s,plane,sun,rim,createPetModel}
    r.shadowMap.enabled=false
    plane.visible=false
    cam.position.set(1.9,1.22,2.5)
    cam.lookAt(0,.32,0)
    const measured=models.map(model=>{
      s.add(model.root)
      r.render(s,cam)
      s.remove(model.root)
      return {calls:r.info.render.calls,triangles:r.info.render.triangles}
    })
    const near=pets.map(pet=>createPetModel(pet,{detail:'close'}))
    const close=near.map(model=>{
      s.add(model.root)
      r.render(s,cam)
      s.remove(model.root)
      const value={calls:r.info.render.calls,triangles:r.info.render.triangles}
      model.dispose()
      return value
    })
    r.shadowMap.enabled=true
    plane.visible=true
    draw(Array(6).fill('parado'),.7)
    return {measured,close,renderer:r.getContext().getParameter(r.getContext().VERSION),
      calls:models.map(m=>m.root.children[0].children.filter(o=>o.isMesh).length)}
  })
  assert.deepEqual(report.calls,[2,2,2,2,2,2])
  assert.deepEqual(report.measured.map(x=>x.calls),[2,2,2,2,2,2])
  assert.deepEqual(report.close.map(x=>x.calls),[3,3,3,3,2,2])
  if (out) {
    await mkdir(out,{recursive:true})
    await page.screenshot({path:path.join(out,'pets-3d-especies.png')})
  }
  const motion=await page.evaluate(()=>{
    const {draw,hashCells}=window.gallery
    const a=['andar','correr','saltitar','cheirar','voar','brincar']
    draw(a,1)
    draw(a,1.34)
    const first=hashCells()
    draw(a,1.58)
    return {first,second:hashCells()}
  })
  motion.first.forEach((h,i)=>assert.notEqual(h,motion.second[i],'silhueta em movimento '+i))
  if (out) await page.screenshot({path:path.join(out,'pets-3d-movimento.png')})
  const reduced=await page.evaluate(()=>{
    const {draw,hashCells,pets}=window.gallery
    pets[0].accessories={neck:'pet_gravata'}
    pets[1].accessories={neck:'pet_coleira'}
    pets[2].accessories={head:'pet_chapeu'}
    pets[3].accessories={head:'pet_oculos_pet'}
    const a=['carinho','escovar','dormir','comer','banho','planar']
    draw(a,2,true,true)
    const first=hashCells()
    draw(a,3.7,true,true)
    return {first,second:hashCells()}
  })
  assert.deepEqual(reduced.first,reduced.second)
  if (out) await page.screenshot({path:path.join(out,'pets-3d-cuidados.png')})
  if(out && process.argv.includes('--motion-video')) {
    const frames=await page.evaluate(()=>{
      const {draw,renderer:r,pets}=window.gallery
      const canvas=document.createElement('canvas')
      canvas.width=900;canvas.height=550
      const ctx=canvas.getContext('2d')
      const labels=['Gato','Cachorro','Coelho','Capivara','Pássaro','Dragão']
      const frames=[]
      for(const p of pets)p.accessories={}
      for(let i=0;i<88;i++) {
        const t=8+i/16
        const actions=i<40?Array(6).fill('andar'):['carinho','correr','dormir','cheirar','voar','brincar']
        draw(actions,t,false,i<40)
        ctx.drawImage(r.domElement,0,0,900,550)
        ctx.font='600 13px system-ui'
        ctx.fillStyle='#324139'
        labels.forEach((l,j)=>ctx.fillText(l+' · '+actions[j],j%3*300+12,Math.floor(j/3)*275+262))
        frames.push(canvas.toDataURL('image/jpeg',.87).split(',')[1])
      }
      return frames
    })
    const encoder=spawn('ffmpeg',['-loglevel','error','-y','-f','image2pipe','-vcodec','mjpeg',
      '-r','16','-i','pipe:0','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',
      path.join(out,'pets-3d-marcha-e-cuidados.mp4')],{windowsHide:true,stdio:['pipe','ignore','inherit']})
    const finished=once(encoder,'close')
    for(const frame of frames) {
      if (!encoder.stdin.write(Buffer.from(frame,'base64'))) await once(encoder.stdin,'drain')
    }
    encoder.stdin.end()
    assert.equal((await finished)[0],0)
  }
  if(out && process.argv.includes('--proofs')) {
    const sheets=await page.evaluate(async()=>{
      const {proofSheets}=await import('/tests/pet-model-3d-proofs.js')
      return proofSheets(window.gallery)
    })
    for(const [name,base64] of Object.entries(sheets)) {
      await writeFile(path.join(out,'pets-3d-prova-'+name+'.png'),Buffer.from(base64,'base64'))
    }
  }
  if (exportPortraits) {
    const folder=path.join(web,'public/modelos/animais-retratos')
    const portraits=await page.evaluate(async ()=>{
      const THREE=await import('three')
      const {renderer:r,scene:s,pets,plane,sun,rim,createPetModel}=window.gallery
      const models=pets.map(pet=>createPetModel({...pet,accessories:{}},{detail:'close'}))
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      r.setScissorTest(false)
      r.setSize(768,768)
      r.setClearColor(0,0)
      s.background=null
      plane.visible=false
      sun.position.set(2.8,4.6,3.9)
      sun.intensity=2.1
      rim.position.set(-1.8,2.3,-1.8)
      rim.intensity=1.35
      const cam=new THREE.OrthographicCamera(-1,1,1,-1,.05,20)
      const target=new THREE.Vector3(), p=new THREE.Vector3()
      const samples=[
        ['sentar',.57,46],['chamar',.31,39],['chamar',.39,47],
        ['parado',.65,53],['chamar',.29,54],['chamar',.30,45],
      ]
      const results=[]
      for (let i=0;i<models.length;i++) {
        const m=models[i], pet={...pets[i],growth:.15,accessories:{}}
        const [action,at,degrees]=samples[i]
        m.update(pet,action,5,.033)
        m.update(pet,action,5+at,.033)
        s.add(m.root)
        m.root.updateMatrixWorld(true)
        const yaw=THREE.MathUtils.degToRad(degrees)
        cam.position.set(3*Math.sin(yaw),.93,3*Math.cos(yaw))
        cam.lookAt(0,.26,0)
        cam.updateMatrixWorld(true)
        const bounds=new THREE.Box3()
        m.root.traverse(o=>{
          if (!o.isSkinnedMesh) return
          for(let j=0;j<o.geometry.attributes.position.count;j++) {
            o.getVertexPosition(j,p).applyMatrix4(o.matrixWorld).applyMatrix4(cam.matrixWorldInverse)
            bounds.expandByPoint(p)
          }
        })
        bounds.getCenter(target)
        const span=Math.max(bounds.max.x-bounds.min.x,bounds.max.y-bounds.min.y)*1.085
        cam.left=target.x-span/2
        cam.right=target.x+span/2
        cam.bottom=target.y-span/2
        cam.top=target.y+span/2
        cam.updateProjectionMatrix()
        r.render(s,cam)
        const thumb=document.createElement('canvas')
        thumb.width=thumb.height=320
        const ctx=thumb.getContext('2d')
        ctx.imageSmoothingQuality='high'
        ctx.drawImage(r.domElement,0,0,320,320)
        const pixels=ctx.getImageData(0,0,320,320).data
        let opaque=0,transparent=0,border=0
        for(let n=0;n<320*320;n++) {
          const alpha=pixels[n*4+3]
          if(alpha===255) opaque++
          if(!alpha) transparent++
          if(n%320===0 || n%320===319 || n<320 || n>=320*319) border+=alpha
        }
        results.push({species:pet.species,url:thumb.toDataURL('image/webp',.95),opaque,transparent,border})
        s.remove(m.root)
      }
      for(const m of models)m.dispose()
      return results
    })
    await mkdir(folder,{recursive:true})
    for (const {species,url,opaque,transparent,border} of portraits) {
      assert.ok(url.startsWith('data:image/webp;base64,'))
      assert.ok(opaque>14000 && transparent>14000 && border===0,species+' alpha / enquadramento')
      await writeFile(path.join(folder,species+'.webp'),Buffer.from(url.split(',')[1],'base64'))
    }
    if (out) {
      await page.setViewportSize({width:960,height:640})
      await page.setContent('<style>*{box-sizing:border-box}body{margin:0;display:grid;grid-template-columns:repeat(3,320px);background:#f1eee7}img{width:320px;height:320px}img:nth-child(even){background:#d2d9d3}</style>'+portraits.map(p=>'<img src="'+p.url+'">').join(''))
      await page.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())))
      await page.screenshot({path:path.join(out,'pets-3d-retratos.png')})
    }
  }
  if (process.argv.includes('--scene')) {
    const sceneCheck=await page.evaluate(async()=>{
      const {compareScene}=await import('/tests/pet-model-3d-scene.js')
      return compareScene(window.gallery)
    })
    assert.ok(sceneCheck.samples.every(sample=>sample.iou>.94),'scene silhouette coverage')
    if(out) for(const [angle,data] of Object.entries(sceneCheck.images)) {
      await writeFile(path.join(out,'scene-'+angle+'.png'),Buffer.from(data,'base64'))
    }
    // Release the gallery's atlas references before testing first-instance assembly.
    await page.goto(page.url())
    const assembly=await page.evaluate(async()=>{
      const {measureAssembly}=await import('/tests/pet-model-3d-scene.js')
      return measureAssembly()
    })
    const metrics={geometry:sceneCheck.geometry,samples:sceneCheck.samples,assembly}
    if(out) await writeFile(path.join(out,'scene-medidas.json'),JSON.stringify(metrics,null,2))
    console.log('Scene',JSON.stringify(metrics.geometry),JSON.stringify(assembly))
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify(report), '6 silhuetas animadas e 6 poses estáveis em movimento reduzido.')
} finally {
  await chrome?.close()
  await new Promise(resolve=>server.close(resolve))
}
