import * as T from 'three'
import { blossom } from './interior.mjs'

const pi = Math.PI
const signs = [-1,1]

// A ridged leaf with pointed tip, visible on both sides even below the canopy.
function leaf(m,base,yaw,rise,length,width,paint) {
  const pos = [0,0,0, -width,.33*rise,.37*length, 0,.51*rise,.45*length,
    width,.33*rise,.37*length, 0,rise,length]
  const face = new T.BufferGeometry()
  face.setAttribute('position', new T.Float32BufferAttribute(pos,3))
  const front = [0,1,2,0,2,3,1,4,2,2,4,3]
  face.setIndex(front)
  face.computeVertexNormals()
  m.solid(face,base,paint,[0,yaw,0])
  face.setIndex([...front].reverse())
  face.computeVertexNormals()
  m.solid(face,base,paint,[0,yaw,0])
}
function petbed(m) {
  m.lathe(0,0,0,[[.002,0],[.65,0],[.76,.05],[.79,.15],[.77,.26],[.72,.32],[.64,.31],
    [.58,.24],[.57,.115],[.002,.115]],'sage',[1.14,1,.96])
  m.ball(0,.16,0,.70,.091,.58,'cream')
  m.lathe(0,0,0,[[.765,.235],[.78,.245],[.765,.253]],'linen',[1.14,1,.96])
  for (const x of [-.29,0,.29]) m.ball(x,.243,.04,.031,.013,.032,'linen')
}
function petbowl(m) {
  m.lathe(0,0,0,[[.001,0],[.327,0],[.354,.03],[.337,.083],[.294,.208],[.272,.222],[.24,.219],
    [.215,.16],[.178,.088],[.001,.086]],'mint')
  m.lathe(0,0,0,[[.335,.018],[.352,.022],[.352,.042],[.342,.051]],'dark')
  for (let i=0;i<16;i++) {
    const a=i*2.4, radius=.182*Math.sqrt(i/16)
    m.ball(Math.cos(a)*radius,.135+.036*Math.cos(radius*7),Math.sin(a)*radius,.038,.034,.031,i%3?'walnut':'oak',[0,a,.2],8)
  }
}
function scratchpost(m) {
  m.box(0,.064,0,.84,.128,.82,'sage',undefined,.055)
  m.cylinder(-.11,.58,0,.112,.123,.95,'honey')
  const helix=[]
  for(let i=0;i<=240;i++) {
    const angle=i/10*pi*2
    helix.push([-.11+.116*Math.cos(angle),.139+i*.00373,.116*Math.sin(angle)])
  }
  m.tube(helix,.020,'linen',360)
  m.box(-.11,1.095,0,.6,.11,.54,'sage',undefined,.048)
  m.beam([.17,1.061,.1],[.23,.779,.15],.009,'linen')
  m.ball(.23,.724,.15,.069,.065,.069,'ochre')
}
function petHouse(m) {
  const w=1.39, d=1.5
  m.box(0,.087,0,w,.174,d,'walnut',undefined,.035)
  for (const s of signs) {
    m.box(s*(w/2-.05),.58,0,.10,.82,d-.10,'honey')
    for(let i=0;i<4;i++) m.box(s*(w/2+.006),.23+i*.202,0,.023,.028,d-.07,'oak')
  }
  const outline=[[-.695,.145],[-.695,.99],[0,1.44],[.695,.99],[.695,.145]]
  m.extrusion(outline,.09,[0,0,-.69],'oak')
  const arch=[]
  for(let i=0;i<=16;i++) {
    const a=i*pi/16; arch.push([.326*Math.cos(a),.614+.326*Math.sin(a)])
  }
  m.extrusion([...outline,[.326,.145],...arch,[-.326,.145]],.094,[0,0,.69],'honey')
  m.tube([[-.326,.157,.747],...arch.slice().reverse().map(([x,y])=>[x,y,.747]),[.326,.157,.747]],.032,'walnut',32)
  for(const s of signs) {
    m.box(s*.392,1.2,0,.962,.098,1.72,'forest',[0,0,-s*.572])
    for (let i=0;i<4;i++) m.box(s*.39,1.25,-.66+i*.435,.95,.023,.026,'sage',[0,0,-s*.572])
  }
  m.box(0,1.494,0,.10,.063,1.75,'forest',undefined,.028)
  m.box(0,.17,.44,.69,.07,.5,'coral',undefined,.03)
}
function fish(m,x,y,z,s,color,dir) {
  m.ball(x,y,z,.123*s,.062*s,.04*s,color)
  m.extrusion([[0,0],[-dir*.078*s,.069*s],[-dir*.078*s,-.059*s]],.023*s,[x-dir*.101*s,y,z],color)
  m.ball(x+dir*.076*s,y+.012*s,z+.032*s,.011*s,.011*s,.006*s,'ink')
  m.ball(x+dir*.076*s,y+.012*s,z-.032*s,.011*s,.011*s,.006*s,'ink')
}
function aquarium(m) {
  m.box(0,.103,0,1.71,.206,.76,'walnut',undefined,.035)
  m.box(0,.221,0,1.58,.052,.64,'sandstone')
  for (const z of [-.35,.35]) {
    m.box(0,.586,z,1.68,.73,.014,'glass')
    m.box(0,.953,z,1.71,.043,.039,'iron')
    m.box(0,.86,z,1.62,.011,.012,'ripple')
  }
  for (const x of [-.835,.835]) {
    m.box(x,.586,0,.013,.73,.70,'glass')
    m.box(x,.953,0,.042,.043,.74,'iron')
    for(const z of [-.35,.35]) m.box(x,.585,z,.028,.704,.028,'iron')
  }
  for(let i=0;i<18;i++) {
    const x=.73*Math.sin(i*2.52),z=.25*Math.cos(i*1.7)
    m.ball(x,.25,z,.044+.013*(i%3),.035,.046,i%2?'basalt':'limestone',undefined,8)
  }
  for(const [x,z] of [[-.55,-.13],[-.35,-.18],[.56,-.10]]) for(let i=0;i<6;i++) {
    leaf(m,[x,.24,z],i*2.4,.18+.06*(i%4),.09+.02*(i%3),.028,i%2?'leaf':'sprout')
  }
  fish(m,-.27,.63,.074,1.26,'ochre',1); fish(m,.28,.53,.04,.97,'coral',-1); fish(m,.07,.71,-.045,.76,'ochre',1)
  for(let i=0;i<4;i++) m.ball(-.64+.04*Math.sin(i),.44+i*.098,.09,.021,.022,.021,'ripple',undefined,8)
}
function hammock(m) {
  for(const s of signs) {
    m.box(s*1.1,.067,0,.34,.134,.85,'walnut',undefined,.035)
    m.beam([s*1.07,.10,0],[s*1.41,1.31,0],.065,'honey',.051)
    m.cylinder(s*1.405,1.27,0,.057,.060,.078,'iron')
    for(let j=-2;j<=2;j++) {
      m.beam([s*1.40,1.25,0],[s*1.11,.98,j*.177],.013,'linen')
    }
    m.beam([s*1.11,.98,-.37],[s*1.11,.98,.37],.029,'oak')
  }
  // Sewn bands follow a catenary-like sag and curl upward at both selvedges.
  const colors=['indigo','cream','sage','cream','coral','ochre','cream','indigo','sage']
  function point(t,v) {return [t*1.11,.44+.54*t*t+.115*v*v*(1-t*t),v*(.358+.055*(1-t*t))]}
  for(let j=0;j<colors.length;j++) {
    const a=-1+2*j/colors.length,b=-1+2*(j+1)/colors.length
    const coords=[],idx=[]
    for(let i=0;i<=20;i++){
      const t=i/10-1
      coords.push(...point(t,a),...point(t,b))
      if(i<20){const k=2*i;idx.push(k,k+1,k+2,k+2,k+1,k+3)}
    }
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(coords,3))
    geo.setIndex(idx);geo.computeVertexNormals();m.solid(geo,[0,0,0],colors[j])
    geo.setIndex([...idx].reverse());geo.computeVertexNormals();m.solid(geo,[0,-.004,0],colors[j])
  }
  for(const v of signs) m.tube(Array.from({length:15},(_,i)=>point(i/7-1,v)),.012,'cream')
}
function grill(m) {
  for(const [x,z] of [[-.40,-.27],[-.40,.28],[.19,0]]) m.beam([x,.035,z],[-.15+(x+.15)*.60,.65,z*.6],.034,'iron')
  m.lathe(-.15,.49,0,[[.001,0],[.13,.017],[.24,.103],[.33,.221],[.372,.35],[.358,.37],[.33,.32],[.22,.16],[.001,.07]],'iron')
  m.lathe(-.15,.825,0,[[.362,0],[.379,.01],[.379,.035],[.352,.035]],'steel')
  for(let i=-4;i<=4;i++) {
    const x=i*.073, dz=Math.sqrt(.338**2-x**2)
    m.beam([-.15+x,.854,-dz],[-.15+x,.854,dz],.010,'steel')
  }
  for (const [x,z] of [[-.29,-.09],[-.10,.05],[-.01,-.1],[-.34,.12]]) m.ball(x,.785,z,.064,.049,.052,'basalt')
  m.box(.495,.808,0,.41,.056,.47,'honey',undefined,.02)
  m.beam([.20,.71,-.15],[.635,.78,-.15],.02,'iron')
  m.beam([.20,.71,.15],[.635,.78,.15],.02,'iron')
  m.beam([.69,.803,-.23],[.69,.803,.23],.019,'steel')
}
function planter(m,w,d,h,paint='honey') {
  m.box(0,h*.44,0,w-.10,h*.88,d-.10,paint,undefined,.027)
  for(const z of signs) m.box(0,h*.88,z*(d-.055)/2,w,.105,.055,paint)
  for(const x of signs) m.box(x*(w-.055)/2,h*.88,0,.055,.105,d-.11,paint)
  m.box(0,h*.9,0,w-.122,.021,d-.122,'soil')
}
function garden(m) {
  planter(m,1.84,1.65,.25,'oak')
  for(let i=0;i<3;i++) for(let j=0;j<3;j++){
    const x=(i-1)*.52,z=(j-1)*.46
    m.ball(x,.235,z,.19,.06,.17,'soil')
    for(let k=0;k<7;k++) leaf(m,[x,.262,z],k*2.4+i,.15+.04*(k%3),.17,.052,k%2?'forest':'sprout')
    if(i===2) m.ball(x,.32,z,.072,.068,.074,'bloom')
  }
}
function swing(m) {
  for(const s of signs) {
    for(const t of signs) {
      m.beam([s*.83,.015,t*.74],[s*.74,1.81,0],.066,'honey',.061)
    }
    m.beam([s*.80,.65,-.48],[s*.80,.65,.48],.043,'oak')
  }
  m.beam([-.95,1.84,0],[.95,1.84,0],.077,'walnut')
  for (const s of signs) {
    m.beam([s*.49,1.81,0],[s*.49,.57,.09],.018,'linen')
    for(const t of signs) m.beam([s*.49,.74,.075],[s*.49,.49,t*.16+.095],.013,'linen')
    m.cylinder(s*.49,1.83,0,.09,.09,.06,'iron',[0,0,pi/2])
  }
  m.box(0,.48,.095,1.10,.087,.47,'coral',undefined,.032)
}
function tree(m) {
  m.lathe(0,0,0,[[.001,0],[.22,0],[.17,.21],[.124,.73],[.106,1.25],[.073,1.83],[.041,2.15]],'walnut')
  for(let i=0;i<8;i++) {
    const a=i*2.4,r=.49+ .06*(i%3),x=Math.cos(a)*r,z=Math.sin(a)*r
    const y=1.58+.17*(i%4)
    m.beam([0,.73+.077*i,0],[x*.65,y-.29,z*.65],.075,'walnut',.048)
    m.beam([x*.65,y-.29,z*.65],[x,y+.12,z],.05,'oak',.023)
    m.solid(new T.IcosahedronGeometry(1,1),[x,y+.25,z],['forest','leaf','sprout','leaf'][i%4],
      [.2*i,.7*i,.17*i],[.39,.41+.06*(i%3),.38])
  }
  m.solid(new T.IcosahedronGeometry(1,1),[.04,2.4,-.04],'leaf',[.2,.4,0],[.58,.49,.55])
  for(let i=0;i<5;i++) {
    const a=i*1.26
    m.beam([Math.cos(a)*.25,.035,Math.sin(a)*.25],[0,.25,0],.034,'walnut',.077)
  }
}
function clothesline(m) {
  for(const s of signs){
    m.cylinder(s*1.35,.07,0,.13,.145,.14,'basalt')
    m.beam([s*1.35,.14,0],[s*1.35,1.66,0],.04,'honey')
    m.beam([s*1.35,1.56,-.33],[s*1.35,1.56,.33],.035,'oak')
  }
  for(const z of [-.27,.27]) {
    m.tube([[-1.35,1.55,z],[0,1.46,z],[1.35,1.55,z]],.009,'linen')
  }
  for(const [x,w,h,z,paint] of [[-.77,.54,.68,.27,'cream'],[.08,.59,.49,.27,'sage'],[.82,.34,.43,.27,'ochre'],[-.20,.72,.69,-.27,'coral']]){
    const y=1.46+.09*(x/1.35)**2
    const cloth=[],idx=[]
    for(let i=0;i<=10;i++){
      const u=i/10, dx=x+(u-.5)*w, wave=Math.sin(u*pi*4)*.026
      cloth.push(dx,y-.006,z,dx,y-h+.026*Math.cos(u*pi*3),z+wave+.055)
      if(i<10) {const k=i*2;idx.push(k,k+1,k+2,k+2,k+1,k+3)}
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(cloth,3))
    g.setIndex(idx);g.computeVertexNormals();m.solid(g,[0,0,0],paint)
    g.setIndex([...idx].reverse());g.computeVertexNormals();m.solid(g,[0,0,-.003],paint)
    for(const s of signs) m.box(x+s*w*.38,y+.006,z,.028,.087,.034,'honey',[0,0,s*.07])
  }
}
function gardenstool(m) {
  for(let i=0;i<3;i++){
    const a=i*2*pi/3
    m.beam([.29*Math.cos(a),.022,.29*Math.sin(a)],[.18*Math.cos(a),.43,.18*Math.sin(a)],.041,'walnut',.051)
  }
  m.cylinder(0,.45,0,.339,.328,.103,'honey')
  for(let i=0;i<3;i++){
    const a=i*2*pi/3
    m.cylinder(.18*Math.cos(a),.505,.18*Math.sin(a),.025,.025,.012,'endgrain')
  }
}
function fountain(m) {
  m.lathe(0,0,0,[[.001,0],[.72,0],[.78,.07],[.88,.13],[.919,.26],[.89,.31],[.84,.31],[.79,.23],[.71,.15],[.001,.15]],'limestone')
  m.cylinder(0,.211,0,.81,.79,.04,'poolblue',undefined,40)
  m.lathe(0,.2,0,[[.001,0],[.24,0],[.26,.08],[.18,.14],[.14,.54],[.19,.61],[.37,.68],[.43,.75],[.421,.78],[.38,.79],[.31,.73],[.001,.70]],'sandstone')
  m.cylinder(0,.936,0,.345,.32,.017,'poolblue')
  m.lathe(0,.93,0,[[.094,0],[.085,.14],[.057,.18]],'limestone')
  for(let i=0;i<6;i++){
    const a=i*pi/3, point=(r,y)=>[r*Math.cos(a),y,r*Math.sin(a)]
    m.tube([point(.04,1.085),point(.15,1.29),point(.24,1.22),point(.32,.95)],.012,'ripple')
    m.tube([point(.39,.97),point(.45,.94),point(.48,.77),point(.51,.24)],.012,'poolblue')
  }
}
function picnic(m) {
  for(const x of [-.88,.88]){
    for(const s of signs) m.box(x,.44,s*.30,.14,.994,.12,'walnut',[s*.48,0,0])
    m.box(x,.397,0,.16,.13,1.72,'oak')
  }
  for(let j=-2;j<=2;j++) m.box(0,.897,j*.193,2.68,.093,.183,j%2?'honey':'oak',undefined,.013)
  for(const s of signs) for(let j=0;j<2;j++) m.box(0,.494,s*(.676+j*.16),2.65,.084,.151,'honey',undefined,.012)
  m.beam([-.97,.374,0],[0,.844,0],.048,'walnut')
  m.beam([.97,.374,0],[0,.844,0],.048,'walnut')
}
function plantBed(m,lavender) {
  planter(m,1.91,.79,.32,lavender?'clay':'honey')
  for(let i=0;i<5;i++){
    const x=(i-2)*.32,z=(i%2-.5)*.17
    for(let j=0;j<5;j++){
      const a=j*2.4+i*.7
      leaf(m,[x,.30,z],a,.14+.034*(j%3),.135,.035,j%2?'leaf':'forest')
      if(j>(lavender?2:0)) continue
      const dx=.112*Math.cos(a),dz=.106*Math.sin(a),height=.57+.083*Math.cos(i+j)
      m.beam([x,.31,z],[x+dx,height,z+dz],.009,'forest')
      if(lavender) {
        for(let k=0;k<4;k++) m.ball(x+dx*(1+.05*k),height+.028*k,z+dz*(1+.05*k),.039-k*.005,.031,.034-k*.004,k%2?'lavender':'lilac',undefined,8)
      } else blossom(m,x+dx,height,z+dz,1.20,['bloom','cream','ochre','rose','lavender'][i])
    }
  }
}
function birdhouse(m) {
  m.cylinder(0,.05,0,.17,.20,.1,'basalt')
  m.beam([0,.10,0],[0,1.14,0],.055,'walnut')
  m.box(0,1.15,0,.62,.08,.51,'honey')
  const pentagon=[[-.264,0],[.264,0],[.264,.37],[0,.61],[-.264,.37]]
  const round=Array.from({length:28},(_,i)=>[.083*Math.cos(i*2*pi/28),.265+.083*Math.sin(i*2*pi/28)])
  m.extrusion(pentagon,.054,[0,1.18,.210],'sage',undefined,[round])
  m.extrusion(pentagon,.045,[0,1.18,-.21],'forest')
  for(const s of signs){
    m.box(s*.244,1.36,0,.04,.36,.42,'sage')
    m.box(s*.162,1.65,0,.438,.055,.58,'walnut',[0,0,-s*.736])
  }
  m.beam([0,1.32,.23],[0,1.32,.373],.021,'honey')
}
function roundedRect(w,d,r) {
  const pts=[]
  for(const [cx,cy,start] of [[w/2-r,d/2-r,0],[-w/2+r,d/2-r,pi/2],[-w/2+r,-d/2+r,pi],[w/2-r,-d/2+r,3*pi/2]]){
    for(let j=0;j<=6;j++){const a=start+j*pi/12;pts.push([cx+r*Math.cos(a),cy+r*Math.sin(a)])}
  }
  return pts
}
function pool(m){
  const face=[-pi/2,0,0],outer=roundedRect(2.93,1.92,.30),inner=roundedRect(2.67,1.66,.20)
  m.extrusion(outer,.23,[0,.115,0],'mint',face,[inner])
  m.extrusion(outer,.068,[0,.246,0],'limestone',face,[inner])
  m.extrusion(inner,.035,[0,.191,0],'poolblue',face)
  for(let i=0;i<7;i++){
    const x=-.77+(i%3)*.74,z=-.52+Math.floor(i/3)*.47
    m.tube([[x-.14,.214,z],[x-.04,.215,z+.026],[x+.064,.214,z+.023],[x+.175,.214,z-.018]],.006,'ripple',8)
  }
  for(const x of [.57,.93]){
    m.tube([[x,.28,.89],[x,.52,.88],[x,.57,.80],[x,.52,.68],[x,.20,.65]],.024,'steel')
  }
  m.beam([.57,.31,.659],[.93,.31,.659],.023,'steel')
}
function fence(m,corner) {
  const centers=corner?[0]:[-.5,.5]
  for(const x of centers){
    // Full-cell paver fixes the grid center for the asymmetric SW elbow.
    m.extrusion(roundedRect(1,1,.19),.024,[x,.012,0],'sandstone',[-pi/2,0,0])
    m.box(x,.094,0,.252,.14,.252,'limestone',undefined,.013)
    m.box(x,.39,0,.164,.47,.164,'honey',undefined,.012)
    m.box(x,.647,0,.207,.064,.207,'oak',undefined,.016)
    m.cylinder(x,.701,0,0,.142,.066,'honey',[0,pi/4,0],4)
  }
  for(const y of [.285,.515]){
    if(corner){
      m.box(-.25,y,0,.50,.09,.10,'oak')
      m.box(0,y,.25,.10,.09,.50,'oak')
    }else m.box(0,y,0,2,.09,.1,'oak')
  }
}
function divider(m) {
  m.box(0,.082,0,1.96,.164,.39,'walnut',undefined,.023)
  for(let i=0;i<9;i++) m.box((i-4)*.218,.88,0,.106,1.44,.14,'honey',[0,.18,0],.009)
  m.box(0,1.625,0,1.96,.098,.226,'oak',undefined,.012)
}
function arch(m) {
  for(const s of signs){
    m.box(s*.754,.092,0,.405,.184,.6,'sandstone',undefined,.023)
    for(let i=0;i<3;i++) m.box(s*.754,.35+i*.331,0,.31,.324,.405,i%2?'sandstone':'limestone',undefined,.012)
    m.box(s*.754,1.218,0,.41,.12,.50,'sandstone',undefined,.015)
  }
  const count=11
  for(let i=0;i<count;i++){
    const a=i*pi/count+.004,b=(i+1)*pi/count-.004, outer=i===5?.951:.907
    const stone=[[.603*Math.cos(a),.603*Math.sin(a)],[outer*Math.cos(a),outer*Math.sin(a)],
      [outer*Math.cos(b),outer*Math.sin(b)],[.603*Math.cos(b),.603*Math.sin(b)]]
    m.extrusion(stone,i===5?.485:.40,[0,1.277,0],i===5?'clay':i%3?'limestone':'sandstone')
  }
}
export const gardens = { petbed,petbowl,scratchpost,pethouse:petHouse,aquarium,hammock,grill,garden,swing,tree,clothesline,gardenstool,
  fountain,picnic_table:picnic,flowerbed:m=>plantBed(m,false),birdhouse,pool,slat_divider:divider,rail_fence:m=>fence(m,false),
  fence_corner:m=>fence(m,true),garden_arch:arch,lavender_planter:m=>plantBed(m,true) }
