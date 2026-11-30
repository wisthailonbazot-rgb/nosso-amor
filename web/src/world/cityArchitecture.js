import * as T from 'three'
import { CITY_PLACES } from '../render/cityMap.js'
import { LotGeometry } from './lotGeometry.js'
import { createLotMaterials } from './lotMaterials.js'
import { addStreets, curb, streetTree } from './cityStreets.js'

const pi=Math.PI
const ink='#334845',cream='#f4e5cc',timered='#bd7853'
const V=(x,y,z)=>new T.Vector3(x,y,z)

// All façades use local +Z as their public face. Signs are painted on
// physical shop fascia, sharing a single atlas, material and draw call.
function lettering() {
  const canvas=document.createElement('canvas')
  canvas.width=1024;canvas.height=512
  const c=canvas.getContext('2d')
  const words=[
    ['FLIPERAMA','#364251','#ffdc98'],['MERCADO','#8f543f','#fff1cd'],
    ['PET SHOP','#316d68','#fff0cf'],['CENTRAL','#36596c','#f7e9bd'],
    ['PRAÇA','#54735a','#f5e6c9'],['CAFÉ','#765742','#ffe8c9'],
  ]
  const pos=[],normal=[],uv=[]
  words.forEach(([word,bg,fg],i)=>{
    const x=i%2*512,y=Math.floor(i/2)*128
    c.fillStyle=bg;c.fillRect(x,y,512,128)
    c.strokeStyle=fg;c.lineWidth=2;c.strokeRect(x+12,y+12,488,104)
    c.font='bold 60px Georgia';c.textAlign='center';c.textBaseline='middle'
    c.fillStyle=fg;c.fillText(word,x+256,y+67,465)
  })
  function add(word,origin,w,h,angle=0){
    const i=words.findIndex(row=>row[0]===word),col=i%2,row=Math.floor(i/2)
    for(const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]){
      const x=(u-.5)*w
      pos.push(origin.x+x*Math.cos(angle),origin.y+(v-.5)*h,origin.z-x*Math.sin(angle))
      normal.push(Math.sin(angle),0,Math.cos(angle))
      uv.push((col+.005+u*.99)/2,1-(row+1-.005-v*.99)/4)
    }
  }
  function finish(){
    const geometry=new T.BufferGeometry()
    for(const [name,array,n] of [['position',pos,3],['normal',normal,3],['uv',uv,2]])geometry.setAttribute(name,new T.Float32BufferAttribute(array,n))
    const texture=new T.CanvasTexture(canvas)
    texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4
    const material=new T.MeshStandardMaterial({map:texture,roughness:.88})
    const mesh=new T.Mesh(geometry,material)
    mesh.name='Letreiros de fachada'
    return {mesh,dispose(){geometry.dispose();material.dispose();texture.dispose()}}
  }
  return {add,finish,positions:pos}
}
function frontage(b,labels,cx,cz,yaw=0) {
  const point=(x,y,z)=>V(cx+x*Math.cos(yaw)+z*Math.sin(yaw),curb+y,cz-x*Math.sin(yaw)+z*Math.cos(yaw))
  function box(mat,x,bottom,z,w,h,d,color,rx=0,rz=0){
    const p=point(x,bottom+h/2,z)
    const q=new T.Quaternion().setFromEuler(new T.Euler(rx,yaw,rz,'YXZ'))
    b.shape(mat,b.templates.box,p.x,p.y,p.z,w,h,d,color,0,q)
  }
  function round(mat,x,bottom,z,w,h,d,color){
    const p=point(x,bottom+h/2,z)
    b.shape(mat,b.templates.round,p.x,p.y,p.z,w,h,d,color,yaw)
  }
  const beam=(a,end,r,color,mat='metal')=>b.branch(mat,point(...a),point(...end),r,color)
  const sign=(text,x,y,z,w,h)=>labels.add(text,point(x,y,z),w,h,yaw)
  return {box,round,beam,sign,point,yaw}
}

function windowFrame(f,x,y,z,w,h,shutters=false) {
  f.box('carvalho',x,y,z,w+.085,h+.075,.067,'#9b8569')
  f.box('solid',x,y+.039,z+.038,w-.035,h-.022,.035,'#456567')
  f.box('solid',x-w*.18,y+.065,z+.058,w*.31,h-.086,.014,'#78958e')
  f.box('carvalho',x,y+.027,z+.074,.035,h,.034,cream)
  f.box('carvalho',x,y+h*.57,z+.074,w,.032,.034,cream)
  f.box('pedra',x,y-.025,z+.045,w+.14,.048,.147,cream)
  if(shutters)for(const s of [-1,1]){
    f.box('carvalho',x+s*w*.67,y,z,w*.25,h+.042,.052,'#618683')
    for(let j=0;j<6;j++)f.box('solid',x+s*w*.67,y+.052+j*h/6,z+.036,w*.20,.026,.029,'#82a09a')
  }
}
function door(f,x,z,w,h,color=ink){
  f.box('carvalho',x,.035,z,w+.12,h+.085,.081,'#947757')
  f.box('solid',x,.038,z+.054,w,h,.043,color)
  f.box('solid',x,.41,z+.083,w*.77,h-.49,.024,'#6b908a')
  f.box('metal',x+w*.31,.47,z+.119,.025,.19,.03,'#d7b480')
  f.box('pedra',x,0,z+.141,w+.27,.065,.33,cream)
}
function awning(f,x,y,z,w,reach,color,alternate=true){
  const n=Math.max(3,Math.round(w/.26)),pitch=.22
  for(let i=0;i<n;i++){
    const dx=x-w/2+(i+.5)*w/n,paint=alternate && i%2 ? cream:color
    f.box('linho',dx,y-reach*.11,z+reach/2,w/n+.002,.039,reach*1.04,paint,pitch)
    f.box('linho',dx,y-reach*.22-.112,z+reach,w/n+.002,.12,.027,paint)
  }
  for(const s of [-1,1])f.beam([x+s*w*.47,y-.34,z],[x+s*w*.47,y-reach*.22,z+reach],.035,'#50635b')
}
function hipRoof(f,w,d,y,rise,shade=timered) {
  const inset=Math.min(.68,w*.22),edge=d/2,ridge=w/2-inset
  const p=[[-w/2,y,-edge],[w/2,y,-edge],[w/2,y,edge],[-w/2,y,edge],[-ridge,y+rise,0],[ridge,y+rise,0]]
  const corners=p.map(([x,h,z])=>f.point(x,h,z))
  const mesh=new T.BufferGeometry()
  const indices=[0,4,1,1,4,5,1,5,2,2,5,3,3,5,4,3,4,0]
  mesh.setAttribute('position',new T.Float32BufferAttribute(indices.flatMap(i=>corners[i].toArray()),3))
  mesh.computeVertexNormals()
  // Emit both sides since the underside of the eave is visible from street level.
  const b=f.batch
  b.shape('barro',mesh,0,0,0,1,1,1,shade)
  mesh.setIndex(Array.from({length:indices.length},(_,i)=>indices.length-1-i))
  mesh.computeVertexNormals();b.shape('barro',mesh,0,-.012,0,1,1,1,shade);mesh.dispose()
  for(const s of [-1,1]){
    f.box('carvalho',0,y-.075,s*edge,w,.081,.066,'#a77a59')
    for(let j=0;j<=Math.floor(2*ridge/.16);j++){
      const x=-ridge+j*.16
      f.beam([x,y+.017,s*edge],[x,y+rise+.017,0],.042,'#be8a66','barro')
    }
    for(const a of [-1,1])f.beam([a*w/2,y,s*edge],[a*ridge,y+rise,0],.089,'#cf956e','barro')
  }
  f.beam([-ridge,y+rise+.023,0],[ridge,y+rise+.023,0],.103,'#ce9370','barro')
}
function house(f) {
  f.box('pedra',0,0,0,3.98,.157,2.95,'#c7b79b')
  f.box('reboco',0,.15,-.19,3.76,1.45,2.43,'#e6bc98')
  f.box('reboco',0,.15,1.18,3.80,.075,.69,'#eae0c3')
  windowFrame(f,-.87,.59,1.048,.82,.72,true);door(f,.82,1.051,.59,1.10,'#4b7773')
  for(const x of [-1.76,-.22,1.76]){
    f.box('pedra',x,.22,1.419,.20,.31,.20,cream)
    f.box('carvalho',x,.53,1.419,.114,.91,.114,'#685548')
  }
  f.box('carvalho',0,1.44,1.416,3.75,.10,.13,'#927052')
  f.box('barro',0,1.447,1.20,3.97,.09,.78,'#c28663',.16)
  hipRoof(f,4.09,2.84,1.59,.68)
  f.box('barro',-1.27,1.90,-.59,.31,.55,.36,'#bc8d70')
  f.box('pedra',-1.27,2.42,-.59,.38,.077,.42,cream)
  f.box('pedra',.82,.045,1.65,.89,.104,.29,'#ddd0b5')
}
function arcade(f) {
  f.box('reboco',0,0,0,3.52,1.79,2.46,'#a5b1a5')
  f.box('solid',0,.089,1.226,3.34,1.27,.055,'#404b52')
  for(const s of [-1,1]){
    windowFrame(f,s*1.04,.29,1.291,.83,.89)
    f.box('reboco',s*1.66,.03,1.305,.15,1.82,.26,'#ca9d82')
    // Lit cabinet, recessed monitor hood and sloping control panel.
    f.box('solid',s*1.04,.08,1.388,.44,.47,.28,'#575668')
    f.box('solid',s*1.04,.55,1.385,.43,.28,.13,'#484b55',-.12)
    f.box('solid',s*1.04,.61,1.458,.32,.16,.031,s>0?'#83bbae':'#cb91aa',-.12)
    f.box('solid',s*1.04,.47,1.477,.47,.052,.22,'#daa96c',.13)
  }
  door(f,0,1.28,.66,1.19)
  f.box('metal',0,1.31,1.45,3.66,.18,.59,'#47656b')
  f.box('solid',0,1.401,1.754,3.57,.036,.026,'#ebc793')
  f.box('reboco',0,1.74,0,3.68,.10,2.59,'#d4c6aa')
  f.box('reboco',0,1.76,1.176,2.58,.47,.23,'#bc887a')
  f.box('solid',0,2.16,1.18,2.28,.13,.19,'#64928e')
  f.sign('FLIPERAMA',0,1.978,1.307,2.17,.345)
}
function pets(f) {
  f.box('reboco',0,0,0,3.28,1.52,2.10,'#d2dfc5')
  f.box('ladrilho',0,.03,1.053,3.29,.47,.04,'#b8d1c6')
  door(f,-.70,1.077,.59,1.17,'#45746d')
  windowFrame(f,.63,.37,1.085,1.32,.83)
  awning(f,.59,1.24,1.10,1.70,.50,'#699a8c')
  f.box('reboco',0,1.49,0,3.49,.17,2.30,'#86afa4')
  f.box('metal',.94,1.66,-.47,.67,.21,.46,'#c7c6b8')
  for(let j=0;j<6;j++)f.box('solid',.70+j*.094,1.865,-.47,.029,.012,.30,'#73807c')
  for(const z of [-1.09,1.09])f.box('reboco',0,1.65,z,3.42,.09,.08,cream)
  f.box('reboco',-.70,1.65,.96,1.67,.37,.22,'#80a99c')
  f.sign('PET SHOP',-.70,1.835,1.086,1.43,.29)
  // Paw medallions at both street corners.
  for(const x of [-1.41,1.40]){
    f.box('solid',x,.73,1.105,.30,.27,.05,'#699b88')
    for(const dx of [-.10,0,.10])f.box('solid',x+dx,.99-Math.abs(dx)*.4,1.1,.076,.091,.055,'#699b88')
  }
}
function market(f) {
  f.box('reboco',0,0,0,4.11,2.03,2.95,'#dcb98b')
  f.box('reboco',0,1.00,0,4.19,.105,3.05,'#e9dac0')
  f.box('reboco',0,2.00,0,4.25,.15,3.11,'#e9d8b8')
  f.box('barro',0,2.14,-.08,3.95,.069,2.74,'#af8e72')
  // Caixa d'água, service room, parapet and a small solar hot-water array.
  f.box('reboco',1.21,2.18,-.70,.98,.35,.87,'#ceb78e')
  f.round('solid',1.21,2.52,-.70,.65,.32,.65,'#5b8594')
  f.round('solid',1.21,2.82,-.70,.69,.051,.69,'#496c76')
  for(const x of [-1.12,-.55]){
    f.box('metal',x,2.245,.36,.53,.045,.76,'#415e69',-.16)
    for(let j=0;j<4;j++)f.box('metal',x,2.257+j*.022,.068+j*.143,.51,.014,.012,'#a9bab6')
  }
  for(const z of [-1.41,1.41])f.box('reboco',0,2.19,z,4.09,.13,.10,cream)
  for(const s of [-1,1]){
    windowFrame(f,s*1.19,1.22,1.50,1.08,.56,true)
    windowFrame(f,s*1.37,.23,1.51,.83,.61)
    for(const x of [s*1.47,s*.98])f.box('carvalho',x,1.21,1.67,.041,.39,.037,ink)
    f.box('metal',s*1.22,1.55,1.67,.85,.045,.047,ink)
    f.box('pedra',s*1.22,1.17,1.58,.88,.063,.28,cream)
  }
  door(f,0,1.50,.67,1.07)
  awning(f,0,1.095,1.523,4.10,.66,'#ba7654')
  for(const s of [-1,1])for(let i=0;i<2;i++){
    const x=s*(.93+i*.57)
    f.box('carvalho',x,.12,1.85,.54,.35,.40,'#b29366')
    for(let k=0;k<6;k++){
      const p=f.point(x+(k%3-1)*.134,.49,1.78+Math.floor(k/3)*.14)
      f.batch.shape('solid',f.batch.templates.stone,p.x,p.y,p.z,.146,.143,.134,['#b68346','#779656','#c7805c'][i+(s>0?1:0)])
    }
  }
  f.sign('MERCADO',0,1.614,1.509,1.10,.268)
  // The back faces the southern edge of the model and also has inhabited windows.
  f.box('reboco',0,1.91,-1.493,3.8,.05,.06,cream)
}
function civic(f) {
  f.box('reboco',0,0,0,1.79,2.18,2.34,'#a3bec7')
  f.box('pedra',0,.01,0,1.84,.29,2.39,'#cfc7b4')
  door(f,0,1.203,.62,1.12,'#536e79')
  for(const x of [-.73,.73])f.box('pedra',x,.22,1.22,.127,1.7,.12,cream)
  f.box('reboco',0,1.48,1.217,1.82,.12,.26,cream)
  f.sign('CENTRAL',0,1.312,1.207,1.04,.249)
  f.box('reboco',0,2.15,0,1.94,.146,2.48,cream)
  f.box('reboco',0,2.29,.76,.87,.60,.57,'#95aeb4')
  f.box('pedra',0,2.84,.76,1.02,.105,.68,cream)
  f.box('solid',0,2.39,1.063,.44,.40,.043,'#f2e7c9')
  f.box('metal',-.051,2.55,1.09,.14,.024,.02,ink,0,-.45)
  f.box('metal',.032,2.58,1.092,.023,.13,.02,ink,0,-.33)
}
const buildings={
  casa:{build:house,dx:2.48,dz:1.95},
  missoes:{build:civic,dx:1.07,dz:2.27},
  fliperama:{build:arcade,dx:2.0,dz:1.60},
  petshop:{build:pets,dx:1.92,dz:1.50,yaw:Math.PI*.02},
  mercado:{build:market,dx:2.70,dz:2.89,yaw:Math.PI},
}
function footpath(b,points,width=.62){
  for(let i=1;i<points.length;i++){
    const [ax,az]=points[i-1],[bx,bz]=points[i]
    const x=(ax+bx)/2,z=(az+bz)/2
    b.box('granilite',x,.017,z,width,.046,Math.hypot(bx-ax,bz-az)+.03,'#e8d8ba',Math.atan2(bx-ax,bz-az))
  }
}
function bicycle(b,x,z,yaw,color){
  const f=frontage(b,null,x,z,yaw),wheel=new T.TorusGeometry(.186,.021,6,18)
  for(const dx of [-.29,.29]){
    const pos=f.point(dx,.227,0)
    b.shape('solid',wheel,pos.x,pos.y,pos.z,1,1,1,'#424944',yaw)
    for(let i=0;i<3;i++){
      const a=i*Math.PI/3
      f.beam([dx-.161*Math.cos(a),.227-.161*Math.sin(a),0],[dx+.161*Math.cos(a),.227+.161*Math.sin(a),0],.012,'#aaa99c')
    }
  }
  wheel.dispose()
  for(const [a,c] of [[[-.29,.227,0],[-.11,.480,0]],[[-.11,.480,0],[.01,.226,0]],[[.01,.226,0],[-.29,.227,0]],
    [[.01,.226,0],[.19,.474,0]],[[.19,.474,0],[-.11,.480,0]],[[.29,.227,0],[.15,.56,0]]])f.beam(a,c,.026,color)
  f.beam([-.11,.48,0],[-.13,.55,0],.023,ink)
  f.box('solid',-.13,.55,0,.17,.034,.073,'#634b3f')
  f.beam([.15,.56,0],[.20,.60,0],.023,ink);f.box('metal',.20,.594,0,.043,.023,.19,ink)
}
function streetFronts(b,labels){
  // These internal forecourts connect the street entrance of each lot to
  // its physical door while the official path ends at the gate.
  footpath(b,[[5.3,5.53],[5.3,6.20],[7.5,6.20],[7.5,6.58]],.71)
  footpath(b,[[8.07,4.53],[8.07,5.47],[9.50,5.47]],.76)
  footpath(b,[[13.5,6.5],[13.5,5.47],[16,5.47],[16,4.99]],.89)
  footpath(b,[[14.5,10.52],[14.5,11.88],[16.70,11.88],[16.70,12.49]],.90)
  footpath(b,[[6.5,12.50],[5.92,12.50],[5.92,15.0],[3.25,15.0],[3.25,14.67]],.69)
  // Permeable forecourts, a tiled stoop and low garden walls bring the
  // commerce up to the sidewalk rather than isolating shops in grass.
  for(const [x,z,w,d] of [[16.21,5.66,4.32,1.06],[16.70,12.08,4.70,1.01],[4.24,14.91,3.78,.66]]){
    b.box('pedra',x,.011,z,w,.047,d,'#efdfc0')
  }
  for(let i=0;i<9;i++){
    b.box('carvalho',1.78+i*.37,.28,6.78,.064,.39,.064,'#b99b72')
  }
  b.box('carvalho',3.24,.53,6.78,3.05,.044,.045,'#b99b72')
  bicycle(b,14.72,5.75,-.16,'#8c5847');bicycle(b,15.53,5.85,-.23,'#426f76')
  const f=frontage(b,labels,13.21,15.04,-.15)
  // A market café terrace with a canvas parasol, ribs and bistro stools.
  f.round('metal',0,0,0,.34,.055,.34,ink)
  f.round('metal',0,.05,0,.046,1.41,.046,'#786451')
  f.round('carvalho',0,.45,0,.66,.065,.66,'#c09e72')
  for(const [dx,dz] of [[-.44,.17],[.43,-.16]]){
    f.round('metal',dx,.03,dz,.060,.252,.060,ink)
    f.round('carvalho',dx,.27,dz,.285,.064,.285,'#b99872')
  }
  const cone=new T.ConeGeometry(.68,.24,10,1,true)
  const p=f.point(0,1.37,0)
  b.shape('solid',cone,p.x,p.y,p.z,1,1,1,'#d8b882');cone.dispose()
  for(let j=0;j<10;j++)f.beam([0,1.49,0],[.68*Math.cos(j*Math.PI/5),1.25,.68*Math.sin(j*Math.PI/5)],.018,'#ecd4a6')
  const plaza=frontage(b,labels,16.84,6.37,-.13)
  for(const x of [-.33,.33])plaza.box('carvalho',x,0,0,.055,.68,.055,'#8c7860')
  plaza.box('carvalho',0,.42,0,.86,.29,.063,cream)
  plaza.sign('PRAÇA',0,.564,.037,.78,.227)
}
function neighborhood(b,labels) {
  // Quieter residential lanes frame the commercial crossing.
  for(const [x,z,w,d,h,paint] of [[2.32,1.12,2.14,1.39,.91,'#bbd0bf'],[5.51,1.10,2.48,1.36,1.07,'#e4c89c'],
    [3.24,16.72,2.64,1.45,.99,'#aecccb'],[6.10,16.89,1.92,1.42,1.17,'#d6bbac'],[20.35,16.49,2.03,1.71,.97,'#dfcc9e']]){
    const f=frontage(b,labels,x,z);f.batch=b
    f.box('reboco',0,0,0,w,h,d,paint)
    windowFrame(f,-w*.23,.33,d/2,.46,.40);door(f,w*.23,d/2,.37,.77)
    hipRoof(f,w+.19,d+.19,h,.39,'#c7a07e')
  }
  for(const [x,z,w,d] of [[4.5,6.77,4.83,.11],[1.65,4.76,.12,3.89],[4.8,11.39,5.3,.11],[20.11,14.55,.13,3.94]]){
    b.box('pedra',x,.05,z,w,.235,d,'#ded1b6')
  }
  streetTree(b,6.76,1.11,.54)
}
// Keep the triangles of each destination together for picking. Rendering still
// batches the whole neighborhood by material. The box rejects distant rays.
function beginSilhouette(batch,labels){
  const starts=new Map(Array.from(batch.buckets,([name,data])=>
    [name,[data.pos.length,data.indices.get(0)?.length || 0]]))
  const signStart=labels.positions.length
  return function finish(place,material){
    const positions=labels.positions.slice(signStart)
    const indices=Array.from({length:positions.length/3},(_,i)=>i)
    for(const [name,data] of batch.buckets){
      const [start,indexStart]=starts.get(name) || [0,0]
      if(start===data.pos.length)continue
      const offset=(positions.length-start)/3
      for(let i=start;i<data.pos.length;i++)positions.push(data.pos[i])
      const faces=data.indices.get(0)
      for(let i=indexStart;i<faces.length;i++)indices.push(faces[i]+offset)
    }
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
    geometry.setIndex(indices)
    geometry.computeBoundingBox()
    const mesh=new T.Mesh(geometry,material)
    mesh.userData.place=place
    return {place,box:geometry.boundingBox,mesh}
  }
}

export function createCityArchitecture(){
  const finishes=createLotMaterials(),b=new LotGeometry(finishes.materials),labels=lettering()
  const hits=[],pickMaterial=new T.MeshBasicMaterial()
  function disposeHits(){
    for(const {mesh} of hits)mesh.geometry.dispose()
    pickMaterial.dispose()
  }
  let signs
  try{
    addStreets(b)
    neighborhood(b,labels);streetFronts(b,labels)
    for(const place of CITY_PLACES){
      const spec=buildings[place.code]
      if(!spec) continue
      const cx=place.x+spec.dx,cz=place.y+spec.dz
      const f=frontage(b,labels,cx,cz,spec.yaw);f.batch=b
      const silhouette=beginSilhouette(b,labels)
      spec.build(f)
      const back=frontage(b,labels,cx,cz,(spec.yaw || 0)+pi)
      if(place.code==='mercado'){
        for(const x of [-1.31,0,1.31])windowFrame(back,x,1.23,1.49,.68,.57)
        awning(back,0,1.07,1.50,2.40,.39,'#bc7855')
        back.sign('MERCADO',0,1.85,1.50,1.48,.24)
        windowFrame(back,0,.25,1.50,1.65,.67)
      }
      const side=frontage(b,labels,cx,cz,(spec.yaw || 0)+pi/2)
      if(place.code!=='missoes')windowFrame(side,-.10,.52,(place.code==='casa'?3.76:place.code==='fliperama'?3.52:place.code==='mercado'?4.11:3.28)/2,.64,.53)
      hits.push(silhouette(place,pickMaterial))
    }
    b.finish(0)
    signs=labels.finish();b.root.add(signs.mesh);b.root.name='Bairro do casal'
    return {root:b.root,hits,dispose(){
      disposeHits();signs.mesh.removeFromParent();signs.dispose();b.dispose();finishes.dispose()
    }}
  }catch(error){disposeHits();signs?.dispose();b.dispose();finishes.dispose();throw error}
}
