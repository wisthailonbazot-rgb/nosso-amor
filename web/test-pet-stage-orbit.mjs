import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,PerspectiveCamera,Vector3} from 'three'
import {makeStageCamera} from './src/world/petStageCamera.js'

test('Jardim mantém o pivô fora do centro e cruza a emenda nos dois sentidos',()=>{
  const actor=new Group(),rig=new Group(),root=new Group()
  actor.add(root);root.add(rig)
  const head=new Group()
  head.name='cabeca';head.position.set(.03,.82,.12);rig.add(head)
  actor.position.set(.85,0,-1.4)
  const camera=new PerspectiveCamera(34,.72,.09,60)
  const lens=makeStageCamera(camera,actor,{root},1)
  lens.layout(.72,false)
  const step=Math.PI/90
  for(const close of [false,true]){
    const focus=close?head.getWorldPosition(new Vector3()):actor.position.clone().setY(.68)
    lens.track(close,true,1/60,'gato')
    const start=camera.position.clone(),screen=focus.clone().project(camera)
    const radius=camera.position.distanceTo(focus)
    assert.ok(Math.abs(screen.x)<.9 && Math.abs(screen.y)<.9)
    for(const direction of [1,-1]){
      let previous=camera.getWorldDirection(new Vector3())
      for(let i=0;i<360;i++){
        lens.orbit(direction*step/.012,0)
        lens.track(close,false,1/60,'gato')
        const next=camera.getWorldDirection(new Vector3())
        const yaw=Math.atan2(next.x*previous.z-next.z*previous.x,next.x*previous.x+next.z*previous.z)
        assert.ok(Math.abs(yaw+direction*step)<1e-8)
        const projected=focus.clone().project(camera)
        if(close){
          assert.ok(Math.abs(projected.x)<.6 && Math.abs(projected.y)<.6)
          assert.ok(camera.position.distanceTo(focus)<radius*1.8)
          assert.ok(next.angleTo(previous)<step*1.3,'mudança contínua para a vista traseira')
        }else{
          assert.ok(projected.distanceTo(screen)<1e-8)
          assert.ok(Math.abs(camera.position.distanceTo(focus)-radius)<1e-8)
        }
        previous=next
      }
      assert.ok(start.distanceTo(camera.position)<1e-8)
    }
  }
})
