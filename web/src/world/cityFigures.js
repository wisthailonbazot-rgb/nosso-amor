import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const pi=Math.PI
const look={skin:'#eec1a2',hair_color:'#34251f',eye_color:'#403330',hair_style:'curto',
  top:'camiseta',top_color:'#517caa',bottom:'jeans',bottom_color:'#3f5b75',shoes:'tenis',shoes_color:'#e5dfd1'}

// Each articulated segment is one vertex-colored mesh. Caps, shoes, hair and
// clothes have real volumes but do not add a draw call for each detail.
export function figureWorkshop(){
  const sphere=new T.SphereGeometry(.5,12,9),box=new T.BoxGeometry(),tube=new T.CylinderGeometry(.5,.5,1,12)
  const flare=new T.CylinderGeometry(.37,.50,1,14),cap=new T.SphereGeometry(.5,14,7,0,2*pi,0,pi*.57)
  const rounded=new RoundedBoxGeometry(1,1,1,1,.12)
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.78,metalness:.035})
  const own=new Set()
  function part(name,build){
    const pieces=[]
    function add(g,x,y,z,w,h,d,color,rx=0,ry=0,rz=0){
      const mesh=g.clone()
      mesh.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x,y,z),new T.Quaternion().setFromEuler(new T.Euler(rx,ry,rz)),new T.Vector3(w,h,d)))
      mesh.deleteAttribute('uv')
      // RoundedBoxGeometry is nonindexed; harmonize with the indexed templates.
      if(!mesh.index)mesh.setIndex(Array.from({length:mesh.attributes.position.count},(_,i)=>i))
      const c=new T.Color(color),rgb=new Float32Array(mesh.attributes.position.count*3)
      for(let i=0;i<rgb.length;i+=3){rgb[i]=c.r;rgb[i+1]=c.g;rgb[i+2]=c.b}
      mesh.setAttribute('color',new T.BufferAttribute(rgb,3));pieces.push(mesh)
    }
    build(add)
    const geom=mergeGeometries(pieces)
    for(const source of pieces)source.dispose()
    const mesh=new T.Mesh(geom,material)
    mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;own.add(geom)
    return mesh
  }
  function release(root){
    root.removeFromParent()
    root.traverse(node=>{if(own.delete(node.geometry))node.geometry.dispose()})
    root.clear()
  }
  function person(config={},name='Pedestre'){
    const a={...look,...config},root=new T.Group(),body=new T.Group()
    const {skin,hair_color:hair,top_color:shirt,bottom_color:pants,shoes_color:shoe}=a
    const curves=a.corpo==='curvas',skirt=a.bottom==='saia' || a.top==='vestido'
    root.name=name;root.add(body)
    const torso=part('Rosto e roupa',put=>{
      put(sphere,0,.49,0,curves?.258:.241,.19,.189,skirt?shirt:pants)
      put(sphere,0,.654,0,curves?.268:.287,.346,.184,shirt)
      put(tube,0,.827,0,.106,.088,.108,skin)
      put(sphere,0,.950,.007,.233,.267,.217,skin)
      for(const s of [-1,1]){
        put(sphere,s*.112,.951,.005,.041,.064,.040,skin)
        put(sphere,s*.046,.968,.102,.026,a.eyes==='fechado'?.007:.017,.013,a.eye_color)
        put(box,s*.046,.993,.096,.041,.008,.014,hair,0,0,s*.08)
      }
      put(sphere,0,.943,.110,.031,.032,.029,skin)
      put(sphere,0,.910,.104,.039,.009,.008,'#a36b5f')
      put(cap,0,.983,-.007,.245,.224,.230,hair)
      const style=a.hair_style
      if(['medio','longo','chanel','trancas'].includes(style)){
        const length=style==='longo'?.297:.159
        put(sphere,0,.919-length*.19,-.063,.240,length,.163,hair)
        for(const s of [-1,1])put(sphere,s*.098,.948-length*.22,-.007,.063,length,.095,hair,0,0,s*.05)
      }
      if(['afro','cacheado'].includes(style))for(let i=0;i<11;i++){
        const angle=i*2.4
        put(sphere,.093*Math.sin(angle),1.027+.036*Math.sin(i),.081*Math.cos(angle),.118,.112,.108,hair)
      }
      if(style==='coque' || style==='rabo')put(sphere,0,style==='coque'?1.085:.924,-.115,.141,style==='coque'?.13:.237,.146,hair,-.32)
      if(style==='moicano')put(sphere,0,1.067,0,.072,.139,.221,hair)
      if(style==='franja')put(sphere,-.032,1.016,.079,.164,.067,.075,hair,0,0,.17)
      if(skirt)put(flare,0,.464,0,.317,.215,.225,a.top==='vestido'?shirt:pants)
      if(['social','jaqueta','xadrez'].includes(a.top)){
        put(box,0,.678,.089,.016,.194,.016,'#debfa2')
        if(a.top==='xadrez')for(const y of [.615,.678,.737])put(box,0,y,.084,.202,.015,.02,'#b39a86')
      }
      if(a.head==='bone' || a.head==='touca'){
        put(cap,0,1.026,-.002,.252,.170,.244,a.head==='bone'?shirt:'#ac795c')
        if(a.head==='bone')put(sphere,0,1.043,.114,.212,.028,.148,shirt)
      }
      if(a.head==='oculos')for(const s of [-1,1])put(box,s*.054,.967,.113,.084,.049,.016,'#3b4548')
      if(a.head==='coroa')put(flare,0,1.078,0,.211,.077,.206,'#e1b458')
      if(a.head==='laco')for(const s of [-1,1])put(sphere,-.085+s*.028,1.059,.055,.066,.057,.037,'#c66c7a',0,0,s*.48)
      if(a.extra==='mochila')put(sphere,0,.644,-.107,.214,.251,.105,'#b88458')
      if(a.extra==='colar')put(sphere,0,.762,.087,.037,.052,.015,'#ecba69')
      if(a.extra==='fone')for(const s of [-1,1])put(sphere,s*.121,.955,.002,.046,.087,.073,'#4d5460')
      if(a.extra==='asa')for(const s of [-1,1])put(sphere,s*.13,.697,-.112,.117,.255,.050,'#e8ded5',0,0,-s*.47)
    })
    body.add(torso)
    const arms=[],legs=[]
    for(const side of [-1,1]){
      const thigh=part('Coxa',put=>put(sphere,0,-.097,0,.108,.245,.126,skirt?skin:pants))
      const shin=part('Canela',put=>put(sphere,0,-.096,-.004,.085,.225,.093,skirt || a.bottom==='short'?skin:pants))
      const foot=part('Sapato',put=>{
        put(sphere,0,.006,.029,.105,a.shoes==='bota'?.117:.064,.167,shoe)
        put(sphere,0,-.022,.035,.108,.024,.169,'#54544e')
      })
      thigh.position.set(side*.065,.439,0);shin.position.y=-.201;foot.position.y=-.205
      body.add(thigh);thigh.add(shin);shin.add(foot);legs.push({thigh,shin,foot})
      const arm=part('Braço',put=>{
        put(sphere,0,-.08,0,.079,.192,.083,a.top==='regata'?skin:shirt)
        put(sphere,0,-.211,.015,.063,.153,.069,['moletom','jaqueta','social'].includes(a.top)?shirt:skin,-.18)
        put(sphere,0,-.291,.027,.065,.083,.067,skin)
      })
      arm.position.set(side*.143,.756,0);arm.rotation.z=side*.065;body.add(arm);arms.push(arm)
    }
    let phase=0,amp=0
    function pose(moving,dt,time,speed=1.18,reduced=false){
      amp+=(Number(moving)-amp)*Math.min(1,dt*12)
      phase+=dt*Math.min(3,Math.max(.65,speed))*7.7
      const stride=Math.sin(phase)*amp*(reduced?.16:.51)
      body.position.y=(-.018+.007*Math.cos(phase*2))*amp
      body.rotation.z=Math.cos(phase)*amp*.018
      torso.rotation.y=-stride*.077
      for(let i=0;i<2;i++){
        const s=i?1:-1
        const t=(phase/(2*pi)+i*.5)%1,stance=.58
        const swing=Math.max(0,(t-stance)/(1-stance))
        const travel=(t<stance?1-2*t/stance:-Math.cos(pi*swing))*amp*(reduced?.065:.13)
        const lift=amp*.083*Math.sin(pi*swing)
        const down=.439+body.position.y-.034-lift
        const length=Math.min(.40599,Math.hypot(down,travel))
        const hip=-Math.atan2(travel,down)-Math.acos(T.MathUtils.clamp((.201**2+length**2-.205**2)/(.402*length),-1,1))
        const knee=pi-Math.acos(T.MathUtils.clamp((.201**2+.205**2-length**2)/(2*.201*.205),-1,1))
        const {thigh,shin,foot}=legs[i]
        thigh.rotation.x=hip;shin.rotation.x=knee;foot.rotation.x=-hip-knee+.15*amp*Math.sin(swing*pi*2)
        arms[i].rotation.x=-s*stride*.71+.045
      }
      if(!moving && !reduced)torso.scale.y=1+.003*Math.sin(time*2.3)
      else torso.scale.y=1
    }
    return {root,pose,dispose:()=>release(root)}
  }

  function car(color,long=false){
    const shell=part(long?'Perua de bairro':'Automóvel',put=>{
      put(rounded,0,.186,0,.501,.197,1.139,color)
      put(rounded,0,.259,.406,.480,.063,.351,color,-.06)
      put(rounded,0,.246,-.435,.476,.071,.252,color,.035)
      // A longitudinal section defines sloped front/rear windshields.
      const sections=long?[[-.47,.244,.201],[-.39,.447,.196],[.22,.46,.189],[.42,.254,.205]]
        :[[-.47,.242,.211],[-.26,.443,.182],[.16,.451,.18],[.39,.251,.206]]
      const verts=[],inds=[]
      for(const [z,h,w] of sections)verts.push(-w,.245,z,w,.245,z,-w,h,z,w,h,z)
      for(let i=0;i<3;i++){
        const a=i*4,b=a+4
        inds.push(a+2,b+2,a+3,a+3,b+2,b+3,a,b,a+2,a+2,b,b+2,a+1,a+3,b+1,b+1,a+3,b+3)
      }
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(verts,3));g.setIndex(inds);g.computeVertexNormals()
      put(g,0,0,0,1,1,1,'#527076');g.dispose()
      put(rounded,0,.447,long?-.082:-.045,.385,.031,long?.60:.432,color)
      for(const s of [-1,1]){
        for(const z of [-.358,.373]){
          put(tube,s*.245,.122,z,.229,.049,.229,'#303734',0,0,pi/2)
          put(tube,s*.271,.122,z,.124,.016,.124,'#c1bfaf',0,0,pi/2)
        }
        put(box,s*.164,.241,.574,.112,.050,.021,'#f5e4ad')
        put(box,s*.170,.235,-.553,.101,.048,.019,'#a5463c')
        put(box,s*.245,.289,.185,.088,.042,.078,color)
        put(box,s*.195,.346,-.075,.022,.194,.031,color)
        for(const z of [-.190,.129])put(box,s*.253,.259,z,.014,.013,.059,'#aeb8ad')
      }
      put(box,0,.165,.566,.213,.041,.017,'#555e5c')
      put(box,0,.159,-.562,.115,.046,.014,'#d9d8c4')
    })
    shell.position.y=.037
    return {root:shell,dispose:()=>release(shell)}
  }
  return {person,car,dispose(){for(const g of own)g.dispose();own.clear();for(const g of [sphere,box,tube,flare,cap,rounded])g.dispose();material.dispose()}}
}
