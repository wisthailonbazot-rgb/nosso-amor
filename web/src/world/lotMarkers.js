import {
  BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry,
  RingGeometry, SphereGeometry,
} from 'three'
import { roomCorners } from '../render/housePlan.js'

export function createLotMarkers() {
  const root=new Group()
  const flat=new PlaneGeometry(1,1).rotateX(-Math.PI/2)
  const selectMaterial=new MeshBasicMaterial({color:0xf9cd65,transparent:true,opacity:.46,depthWrite:false})
  const hoverMaterial=selectMaterial.clone()
  const chosen=new Mesh(flat,selectMaterial), hover=new Mesh(flat,hoverMaterial)
  chosen.visible=hover.visible=false
  chosen.renderOrder=2;hover.renderOrder=3
  root.add(chosen,hover)
  const linesMaterial=new LineBasicMaterial({color:0x533f30,opacity:.39,transparent:true,depthWrite:false})
  let grid=null,gridCode=''
  const survey=new Group()
  survey.visible=false
  root.add(survey)
  const stakeGeometry=new BoxGeometry(.10,.56,.10), cordGeometry=new BoxGeometry(1,.035,.035)
  const wood=new MeshStandardMaterial({color:0x996a42,roughness:.87})
  const twine=new MeshStandardMaterial({color:0xe6a351,roughness:.90})
  const stakes=[],cords=[]
  for(let i=0;i<4;i++){
    const post=new Mesh(stakeGeometry,wood),cord=new Mesh(cordGeometry,twine)
    survey.add(post,cord);stakes.push(post);cords.push(cord)
  }
  const pebble=new SphereGeometry(1,9,6)
  const colors={puddle:0xa88241,poop:0x68462f,fur:0x827363,crumbs:0xc89a52}
  const materials=Object.fromEntries(Object.entries(colors).map(([k,color])=>[k,new MeshStandardMaterial({
    color,roughness:k==='puddle' ? .22 : .91,
  })]))
  const dirt=new Map()
  const ringGeo=new RingGeometry(.38,.43,34).rotateX(-Math.PI/2)
  const ringMat=new MeshBasicMaterial({color:0x88cbb4,transparent:true,opacity:0,depthWrite:false})
  const ring=new Mesh(ringGeo,ringMat)
  ring.visible=false;root.add(ring)
  let ringStart=-10
  function footprint(mesh,room,tile) {
    mesh.visible=!!(room && tile)
    if (!mesh.visible) return
    mesh.position.set(room.x+tile.col+tile.w/2,.055,room.y+tile.row+tile.d/2)
    mesh.scale.set(tile.w,.99,tile.d)
  }
  return {
    root,
    update(state) {
      const {activeRoom,editing,selectedId,hover:preview,plan}=state
      const room=activeRoom && plan.byCode.get(activeRoom.code)
      survey.visible=activeRoom?.unlocked === false
      if(survey.visible){
        const corners=roomCorners(activeRoom,.14)
        corners.forEach(([x,z],i)=>{
          const [endX,endZ]=corners[(i+1)%4]
          stakes[i].position.set(x,.28,z)
          cords[i].position.set((x+endX)/2,.38,(z+endZ)/2)
          cords[i].scale.x=Math.hypot(endX-x,endZ-z)
          cords[i].rotation.y=Math.atan2(z-endZ,endX-x)
        })
      }
      const code=editing && room ? [room.code,room.x,room.y,room.w,room.h].join('/') : ''
      if(code!==gridCode) {
        if(grid){grid.geometry.dispose();grid.removeFromParent();grid=null}
        gridCode=code
        if(room && editing) {
          const points=[]
          for(let i=0;i<=room.w;i++)points.push(room.x+i,.035,room.y,room.x+i,.035,room.y+room.h)
          for(let j=0;j<=room.h;j++)points.push(room.x,.035,room.y+j,room.x+room.w,.035,room.y+j)
          const geometry=new BufferGeometry()
          geometry.setAttribute('position',new Float32BufferAttribute(points,3))
          grid=new LineSegments(geometry,linesMaterial);root.add(grid)
        }
      }
      footprint(chosen,room,editing && room?.items?.find(item=>item.id===selectedId))
      hoverMaterial.color.setHex(preview?.ok===false ? 0xdf6758 : 0x65bf99)
      footprint(hover,room,editing && preview)
      const keep=new Set()
      for(const r of plan.rooms)for(const m of r.mess || []) {
        const key=r.code+':'+m.id
        keep.add(key)
        if(dirt.has(key))continue
        const group=new Group(), mat=materials[m.kind] || materials.crumbs
        const specs=m.kind==='puddle' ? [[0,.024,0,.36,.023,.23],[.16,.021,.12,.16,.018,.12]]
          : m.kind==='poop' ? [[0,.10,0,.21,.10,.17],[-.055,.19,0,.13,.085,.11]]
          : m.kind==='fur' ? [[-.10,.058,.04,.14,.06,.12],[.05,.06,0,.16,.08,.1],[.17,.04,-.08,.10,.04,.08]]
          : [[-.11,.055,.075,.07,.05,.07],[.16,.05,-.09,.07,.045,.065],[.07,.04,.14,.055,.04,.04],[-.18,.04,-.13,.05,.04,.05]]
        for(const [x,y,z,w,h,d] of specs) {
          const bit=new Mesh(pebble,mat);bit.position.set(x,y,z);bit.scale.set(w,h,d)
          bit.castShadow=true;bit.receiveShadow=true;group.add(bit)
        }
        group.position.set(r.x+m.col+.5,0,r.y+m.row+.5)
        group.userData.lotHit={kind:'mess',room:r,mess:m}
        dirt.set(key,group);root.add(group)
      }
      for(const [key,obj] of dirt)if(!keep.has(key)){obj.removeFromParent();dirt.delete(key)}
    },
    pickables:()=>Array.from(dirt.values()),
    pulse(x,z,t) {ringStart=t;ring.position.set(x,.07,z);ring.visible=true},
    animate(t) {
      if(!ring.visible)return
      const age=t-ringStart
      if(age>=.8) {ring.visible=false;return}
      const radius=.8+age*1.7
      ring.scale.setScalar(radius)
      ringMat.opacity=.8-age
    },
    dispose() {
      root.removeFromParent();grid?.geometry.dispose()
      for(const resource of [wood,twine,cordGeometry,stakeGeometry])resource.dispose()
      for(const obj of [flat,selectMaterial,hoverMaterial,linesMaterial,pebble,ringGeo,ringMat,...Object.values(materials)])obj.dispose()
    }
  }
}
