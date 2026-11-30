import * as THREE from 'three'

// Contact sheets from the production rigs. Pose times are expressed in seconds
// since the clip switch so that the three gait samples are repeatable.
export async function proofSheets(gallery) {
  const {renderer:r,scene,plane,pets,createPetModel}=gallery
  const labels=['Gato','Cachorro','Coelho','Capivara','Pássaro','Dragão']
  const titles=['Frente','Três quartos','Perfil','Caminhada · 1','Caminhada · 2','Caminhada · 3']
  const angles=[0,43,90,69,69,69]
  const cellW=218,cellH=173,margin=90,top=47
  const makeCanvas=(w,h)=>{
    const c=document.createElement('canvas')
    c.width=w;c.height=h
    return c.getContext('2d')
  }
  const faceSheet=makeCanvas(960,600), faceBase=makeCanvas(960,600)
  const results={}
  scene.background=new THREE.Color('#e6e8e2')
  plane.visible=true
  r.setScissorTest(false)
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.05,20)
  const focus=new THREE.Vector3()
  const models=pets.map(p=>createPetModel({...p,accessories:{}},{detail:'close'}))
  try {
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    for (const [stage,growth] of [['filhote',0],['adulto',1]]) {
      const sheet=makeCanvas(margin+6*cellW,top+6*cellH)
      sheet.fillStyle='#f8f8f4'
      sheet.fillRect(0,0,sheet.canvas.width,sheet.canvas.height)
      sheet.fillStyle='#24352e'
      sheet.font='600 15px system-ui'
      sheet.fillText(stage==='adulto'?'Adultos':'Filhotes',12,29)
      titles.forEach((title,i)=>sheet.fillText(title,margin+i*cellW+9,29))
      for(let i=0;i<models.length;i++) {
        const m=models[i],pet={...pets[i],growth,accessories:{}}
        scene.add(m.root)
        sheet.fillText(labels[i],12,top+i*cellH+cellH*.50)
        for(let v=0;v<6;v++) {
          const action=v<3?'parado':'andar'
          const t0=100+stage.length*8+i*4
          const time=v<3?.92:[.065,.26,.48][v-3]
          m.update(pet,action,t0,.016)
          m.update(pet,action,t0+time,time)
          // End the blend before sampling the first support phase.
          if (v===3) {m.update(pet,action,t0+.76+time,.016)}
          const theta=angles[v]*Math.PI/180
          const h=.99
          camera.left=-h*.5*cellW/cellH;camera.right=-camera.left
          camera.bottom=-h*.5;camera.top=-camera.bottom
          camera.updateProjectionMatrix()
          const y=.375-.066*(1-growth)
          camera.position.set(3*Math.sin(theta),.77,3*Math.cos(theta))
          camera.lookAt(0,y,0)
          r.setSize(cellW*1.5,cellH*1.5)
          r.render(scene,camera)
          sheet.drawImage(r.domElement,margin+v*cellW,top+i*cellH,cellW,cellH)
        }
        if(stage==='adulto') {
          m.update(pet,'parado',70,1)
          m.update(pet,'parado',70.93,1)
          m.root.getObjectByName('cabeca').getWorldPosition(focus)
          focus.y+=i===2?.045:.010
          camera.position.copy(focus).add(new THREE.Vector3(1.45,.51,2.3))
          camera.lookAt(focus)
          camera.updateMatrixWorld(true)
          m.root.updateMatrixWorld(true)
          const skullBones=new Set()
          m.root.getObjectByName('cabeca').traverse(bone=>skullBones.add(bone))
          const box=new THREE.Box3(),vertex=new THREE.Vector3()
          for(const mesh of m.root.children[0].children.filter(o=>o.isSkinnedMesh)) {
            for(let j=0;j<mesh.geometry.attributes.position.count;j++) {
              const bone=mesh.skeleton.bones[mesh.geometry.attributes.skinIndex.getX(j)]
              const other=mesh.skeleton.bones[mesh.geometry.attributes.skinIndex.getY(j)]
              const attached=skullBones.has(bone)&&mesh.geometry.attributes.skinWeight.getX(j)>.5
              if(!attached && !(skullBones.has(other)&&mesh.geometry.attributes.skinWeight.getY(j)>.5))continue
              mesh.getVertexPosition(j,vertex).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
              box.expandByPoint(vertex)
            }
          }
          const h=Math.max(box.max.y-box.min.y,(box.max.x-box.min.x)*300/320)*1.09
          box.getCenter(focus)
          camera.left=focus.x-h*320/300*.5;camera.right=focus.x+h*320/300*.5
          camera.bottom=focus.y-h*.5;camera.top=focus.y+h*.5
          camera.updateProjectionMatrix()
          r.setSize(512,480)
          r.render(scene,camera)
          faceSheet.drawImage(r.domElement,i%3*320,Math.floor(i/3)*300,320,300)
          const hairs=m.root.getObjectByName('Pelos de cobertura')
          if(hairs)hairs.visible=false
          r.render(scene,camera)
          faceBase.drawImage(r.domElement,i%3*320,Math.floor(i/3)*300,320,300)
          if(hairs)hairs.visible=true
        }
        scene.remove(m.root)
      }
      results[stage]=sheet.canvas.toDataURL('image/png').split(',')[1]
    }
    results.faces=faceSheet.canvas.toDataURL('image/png').split(',')[1]
    results['faces-base']=faceBase.canvas.toDataURL('image/png').split(',')[1]
    return results
  } finally {
    for(const m of models)m.dispose()
  }
}
