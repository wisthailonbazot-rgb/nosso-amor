import * as T from 'three'
import { CITY_COLS, CITY_ROWS, CITY_WALKABLE } from '../render/cityMap.js'
import { clump, flowerSpike, gardenRandom, gardenTree, preparePlants } from './lotLandscapePlants.js'

const V=(x,y,z)=>new T.Vector3(x,y,z)
export const curb=.067
const asphalt='#eeeadf', limestone='#f5efe0', iron='#354843'
const isRoad=(x,z)=>x>=10 && x<12 || z>=8 && z<10

export function streetTree(b,x,z,scale,flowering=false) {
  const random=gardenRandom(Math.floor(x*911+z*271))
  b.branch('casca',V(x,.065,z),V(x+.06,1.22*scale,z),.20*scale,'#b7a391')
  for(let i=0;i<7;i++){
    const a=i*2.4, reach=(.38+random()*.32)*scale
    const dx=Math.cos(a)*reach,dz=Math.sin(a)*reach
    const y=(1.36+random()*.46)*scale
    b.branch('casca',V(x+.03,.76*scale,z),V(x+dx,y,z+dz),.09*scale,'#bbab91')
    for(let j=0;j<3;j++){
      const spread=(j-1)*.23*scale
      b.shape('solid',b.templates.crown,x+dx+spread, y+(.21+random()*.25)*scale,z+dz+Math.sin(i+j)*.16*scale,
        (.71+random()*.36)*scale,(.62+random()*.4)*scale,.88*scale,
        flowering?['#cc8294','#bc7891','#9c9486'][j]:['#70965d','#577f56','#8fa665'][j],a+j)
    }
  }
}
function lamp(b,x,z,turn=1) {
  b.box('pedra',x,curb,z,.22,.10,.22,'#bab2a1')
  b.shape('metal',b.templates.trunk,x,.89,z,.071,1.57,.07,iron)
  b.branch('metal',V(x,1.58,z),V(x+turn*.23,1.78,z),.052,iron)
  b.box('metal',x+turn*.27,1.746,z,.27,.06,.149,iron)
  b.box('solid',x+turn*.27,1.728,z,.22,.016,.111,'#fff1c5')
}
export function cityBench(b,x,z,yaw=0) {
  const put=(mat,dx,y,dz,w,h,d,c)=>{
    b.box(mat,x+dx*Math.cos(yaw)+dz*Math.sin(yaw),curb+y,z-dx*Math.sin(yaw)+dz*Math.cos(yaw),w,h,d,c,yaw)
  }
  for(const s of [-1,1]){
    put('metal',s*.41,0,.006,.061,.28,.30,iron)
    put('metal',s*.41,.22,-.118,.047,.40,.045,iron)
  }
  for(const dz of [-.09,.017,.122]) put('carvalho',0,.271,dz,1.12,.045,.09,'#bb976f')
  for(const y of [.408,.54]) put('carvalho',0,y,-.126,1.12,.101,.048,'#c6a47a')
}
function plaza(b) {
  b.box('pedra',18.01,.005,6.58,6.00,.06,1.69,'#d7c4a7')
  // Calçada portuguesa: a single dark wave crossing the light stone apron.
  for(let i=0;i<42;i++){
    const x=15.14+i*.139,z=6.91+.105*Math.sin(i*.39)
    b.box('solid',x,.067,z,.137,.008,.065,'#69736d',-.26*Math.cos(i*.39))
  }
  const x=18.15,z=6.46
  b.shape('pedra',b.templates.round,x,.14,z,1.35,.17,1.35,'#ddd5bd')
  b.shape('agua',b.templates.round,x,.235,z,1.18,.027,1.18,'#70c6c1')
  b.shape('pedra',b.templates.round,x,.39,z,.267,.34,.267,'#c0b496')
  b.shape('pedra',b.templates.bowl,x,.59,z,.69,.14,.69,'#ded2b3')
  b.shape('agua',b.templates.round,x,.667,z,.61,.018,.61,'#96dad3')
  for(let i=0;i<7;i++){
    const a=i*.898,r=.19
    const curve=new T.CatmullRomCurve3([V(0,.67,0),V(Math.cos(a)*.085,.91,Math.sin(a)*.085),V(Math.cos(a)*r,.91,Math.sin(a)*r),V(Math.cos(a)*.29,.67,Math.sin(a)*.29)])
    const tube=new T.TubeGeometry(curve,10,.012,4,false)
    b.shape('solid',tube,x,0,z,1,1,1,'#a9dfd7');tube.dispose()
  }
  cityBench(b,16.29,6.42,-.12);cityBench(b,19.96,6.68,-.22)
  b.box('pedra',19.88,curb,4.79,2.54,.12,1.38,'#c8c2a9')
  b.box('canteiro',19.88,.18,4.79,2.42,.035,1.27,'#9a9b79')
  gardenTree(b,gardenRandom(4321),20.04,4.84,.82,true)
  const random=gardenRandom(912)
  for(let i=0;i<6;i++)clump(b,random,18.85+i*.38,.215,5.29,.36,i%2?'sword':'tropical')
  lamp(b,15.37,6.52);lamp(b,20.88,6.48,-1)
}
export function addStreets(b) {
  preparePlants(b)
  b.templates.crown=new T.IcosahedronGeometry(.50,1)
  // Break up repeated spherical crowns with twig-scale facets and a lighter
  // leaf surface on the upper lobes. Shared template, baked once per batch.
  const verts=b.templates.crown.attributes.position,colors=[]
  for(let i=0;i<verts.count;i++){
    const x=verts.getX(i),y=verts.getY(i),z=verts.getZ(i)
    const gain=1+.14*Math.sin(x*24+y*11)*Math.cos(z*21)
    verts.setXYZ(i,x*gain,y*gain,z*gain)
    const shade=.80+.18*(y+.52)+.04*Math.sin(x*33+z*12)
    colors.push(shade,shade,shade*.965)
  }
  b.templates.crown.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  b.templates.crown.computeVertexNormals()
  b.templates.bowl=new T.CylinderGeometry(.5,.19,1,24)
  b.box('reboco',11,-.43,9,22.1,.35,18.1,'#aa886b')
  b.box('gramado',11,-.09,9,22,.10,18,'#cfceaa')
  b.box('asfalto',11,.012,9,22,.02,2,asphalt)
  b.box('asfalto',11,.011,9,2,.02,18,asphalt)
  for(const z of [7.5,10.5]) for(const [x,w] of [[5,10],[17,10]]){
    b.box('pedra',x,.012,z,w,curb-.012,1,limestone)
  }
  for(const x of [9.5,12.5]) for(const [z,d] of [[4,8],[14,8]]){
    b.box('pedra',x,.012,z,1,curb-.012,d,limestone)
  }
  for(const cell of CITY_WALKABLE){
    const [x,z]=cell.split(',').map(Number)
    if(isRoad(x,z) || [9,12].includes(x) || [7,10].includes(z))continue
    b.box('pedra',x+.5,.011,z+.5,.997,curb-.011,.997,limestone)
  }
  // The continuous curb breaks at the accessible crossings and at side streets.
  for(let i=0;i<22;i++){
    if(i>=9 && i<=12)continue
    for(const z of [7.98,10.02]) b.box('pedra',i+.5,.016,z,.985,.072,.090,'#e7dbbd')
    if(i%2===0)for(const z of [8.957,9.043])b.box('solid',i+.42,.036,z,.79,.006,.028,'#d3af65')
  }
  for(let j=0;j<18;j++){
    if(j>=7 && j<=10)continue
    for(const x of [9.98,12.02]) b.box('pedra',x,.016,j+.5,.089,.072,.984,'#e7dbbd')
    if(j%2===0)for(const x of [10.957,11.043])b.box('solid',x,.036,j+.43,.028,.006,.79,'#d3af65')
  }
  for(const x of [9.5,12.5]) for(let j=0;j<7;j++) b.box('solid',x,.035,8.136+j*.283,.67,.007,.133,'#f4ead6')
  for(const z of [7.5,10.5]) for(let i=0;i<7;i++) b.box('solid',10.136+i*.283,.035,z,.133,.007,.67,'#f4ead6')
  for(const [x,z,w,d] of [[8.91,9.49,.064,.83],[13.09,8.5,.064,.83],[10.5,6.91,.83,.064],[11.5,11.09,.83,.064]]){
    b.box('solid',x,.035,z,w,.006,d,'#f4ead6')
  }
  for(const [x,z] of [[2.1,7.85],[5.9,10.15],[16.8,10.15],[20.7,7.85]]){
    for(let j=0;j<5;j++)b.box('metal',x+j*.043,.071,z,.023,.008,.111,'#555b50')
  }
  // Recessed tactile paving and level kerb cuts on each zebra approach.
  for(const x of [9.5,12.5])for(const z of [7.84,10.16]){
    b.box('granilite',x,curb+.002,z,.66,.011,.23,'#d7aa60')
    for(let i=0;i<7;i++)for(const dz of [-.054,.054])b.shape('solid',b.templates.round,x+(i-3)*.086,.084,z+dz,.032,.011,.032,'#bc965d')
  }
  for(const x of [9.81,12.18])for(const z of [7.5,10.5])b.box('granilite',x,curb+.002,z,.23,.014,.62,'#dbb875')
  for(const [x,z,yaw] of [[8.95,10.12,-Math.PI/2],[12.14,6.96,Math.PI]]){
    b.shape('metal',b.templates.round,x,.677,z,.060,1.24,.060,iron)
    b.box('metal',x,1.26,z,.165,.32,.112,iron,yaw)
    b.box('metal',x,1.557,z,.182,.034,.178,iron,yaw)
  }
  plaza(b)
  for(const [x,z,s,pink] of [[.98,2.58,.76,false],[.86,6.21,.71,true],[7.74,14.10,.75,false],[20.75,13.78,.86,false],[14.1,16.7,.70,true],[1.15,16.22,.79,false],[12.99,1.12,.67,false],[20.71,1.34,.77,false]]){
    streetTree(b,x,z,s,pink)
  }
  for(const [x,z,t] of [[2,7.14,1],[8.97,6.96,1],[13.02,10.97,-1],[20.71,10.85,-1],[1.12,10.88,1],[12.91,16.67,-1]])lamp(b,x,z,t)
  const random=gardenRandom(324)
  for(const [x,z] of [[1.36,5.85],[2.5,5.85],[7.46,13.30],[20.6,12.4],[13.52,16.31]]){
    clump(b,random,x,.065,z,.49)
    flowerSpike(b,random,x+.19,.065,z+.07,.46)
  }
}
