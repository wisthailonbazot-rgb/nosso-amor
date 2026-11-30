import * as THREE from 'three'
import { clump, flowerSpike, gardenRandom, gardenTree, palm, preparePlants, rock } from './lotLandscapePlants.js'

const TAU = Math.PI * 2
const GRASS = -0.055
const LAKE = { x: 3, z: 7, half: 2 }
const stoneTints = ['#cec9b4','#e3d7c1','#c3c9b8','#e1d5bc']

function surface(positions, indices, colors) {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  if (colors) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function groundRect(batch, mat, x1, z1, x2, z2, top, tint) {
  if (x2 > x1 && z2 > z1) batch.box(mat, (x1+x2)/2, top - 0.055, (z1+z2)/2, x2-x1, 0.055, z2-z1, tint)
}

function shore(a) {
  const r = 1.56 + 0.15 * Math.sin(3*a + 1) + 0.11 * Math.sin(2*a - 0.5) + 0.06 * Math.cos(5*a)
  return [Math.cos(a) * r, Math.sin(a) * r * 1.035]
}

function lake(batch, random) {
  const { x, z, half } = LAKE
  const N = 64
  const contours = [[], [], [], [], []]
  for (let i = 0; i < N; i++) {
    const a = i / N * TAU
    const dx = Math.cos(a), dz = Math.sin(a), side = half / Math.max(Math.abs(dx), Math.abs(dz))
    const [sx, sz] = shore(a)
    contours[0].push(x + dx*side, GRASS, z + dz*side)
    contours[1].push(x + sx*1.055, GRASS + 0.016, z + sz*1.055)
    contours[2].push(x + sx, -0.085, z + sz)
    contours[3].push(x + sx*0.934, -0.14, z + sz*0.934)
    contours[4].push(x + sx*0.76, -0.141, z + sz*0.76)
  }
  const indices = []
  for (let i = 0; i < N; i++) {
    const j = (i+1) % N
    indices.push(i, N+i, j, j, N+i, N+j)
  }
  for (let ring=0; ring<4; ring++) {
    const colors = []
    if (ring === 3) for (const tint of ['#82b1a4','#367889']) {
      const c = new THREE.Color(tint)
      for (let i=0; i<N; i++) colors.push(c.r,c.g,c.b)
    }
    const geo = surface([...contours[ring], ...contours[ring+1]], indices, colors.length ? colors : null)
    batch.shape(['gramado','canteiro','seixo','agua'][ring], geo, 0,0,0,1,1,1)
    geo.dispose()
  }
  const waterPoints = [x,-0.141,z,...contours[4]], fan = []
  for (let i=0; i<N; i++) fan.push(0, (i+1)%N + 1, i+1)
  const body = surface(waterPoints, fan)
  batch.shape('agua',body,0,0,0,1,1,1,'#367889')
  body.dispose()

  for (let i=0; i<42; i++) {
    const a = i * TAU / 42 + random()*0.09
    const [sx, sz] = shore(a)
    const size = (i % 9 < 4 ? 0.26 : 0.095) + random()*0.15
    rock(batch,random,x+sx*0.99,-0.118,z+sz*0.99,size,stoneTints[i%4])
  }
  for (const [a,size] of [[2.9,.56],[3.25,.44],[3.7,.30],[.32,.4],[-1.05,.44]]) {
    const [sx,sz]=shore(a)
    clump(batch,random,x+sx*1.02,-0.07,z+sz*1.02,size,'sword')
  }
  // Slit pad silhouettes, individual waxy blades and a small lotus blossom.
  const disk = new THREE.CircleGeometry(1, 22, 0.14, TAU - 0.34)
  disk.rotateX(-Math.PI/2)
  for (const [dx,dz,r] of [[-.83,-.31,.21],[-.51,-.45,.15],[-.57,-.16,.125],[.83,.17,.17],[.98,-.12,.115]]) {
    batch.shape('folha',disk,x+dx,-0.111,z+dz,r,1,r*.91,'#75915a',random()*TAU)
  }
  disk.dispose()
  for (let i=0; i<11; i++) batch.shape('folha',batch.templates.blade,x-.83,-.105,z-.31,
    .103,.084,.055,i%2?'#dca5ac':'#ecbdba',i*2.39996)
  batch.shape('solid',batch.templates.rock,x-.83,-.069,z-.31,.064,.041,.064,'#d7aa50')

  const ripplePos = [], rippleIndices = []
  for (const [cx,cz,r,a,span] of [[.13,.53,.27,.55,3.5],[.13,.53,.39,2.4,2.2],[-.52,-.36,.45,1.6,1.7],[.79,.1,.33,3.2,1.8]]) {
    const base = ripplePos.length / 3
    for (let k=0; k<=24; k++) {
      const t=k/24, theta=a+t*span
      for (const radius of [r, r+.013*Math.sin(Math.PI*t)]) ripplePos.push(cx+radius*Math.cos(theta),0,cz+radius*Math.sin(theta)*.86)
      if(k<24){const n=base+k*2;rippleIndices.push(n,n+2,n+1,n+1,n+2,n+3)}
    }
  }
  const geo=surface(ripplePos,rippleIndices)
  const material=new THREE.MeshStandardMaterial({color:'#c0d1b4',transparent:true,opacity:.34,side:THREE.DoubleSide,depthWrite:false,roughness:.43})
  const root=new THREE.Mesh(geo,material)
  root.name='Ondulações do lago'
  root.position.set(x,-.128,z)
  return {root,update(t,reduced){
    const phase=reduced?0:t
    batch.materials.agua.normalMap.offset.set(Math.sin(phase*.13)*.029,Math.sin(phase*.21)*.038)
    root.scale.setScalar(1+.036*Math.sin(phase*.85))
    material.opacity=.31+.09*Math.sin(phase*.7)
  },dispose(){root.removeFromParent();geo.dispose();material.dispose()}}
}

function planter(batch,random,x,z,length,depth) {
  const y=0.075
  batch.box('reboco',x,GRASS,z,length,.18,depth,'#c4ad93')
  batch.box('canteiro',x,y+.055,z,length-.10,.016,depth-.10)
  const n=Math.max(3,Math.floor(length/.61))
  for(let i=0;i<n;i++){
    const dx=x-length/2+.32+(length-.64)*i/(n-1)
    const dz=z+(i%2?1:-1)*depth*.16
    clump(batch,random,dx,y+.071,dz,.4+random()*.32,i%3?'tropical':'sword')
    if(i%3===1)flowerSpike(batch,random,dx,y+.071,dz,.65+random()*.17)
  }
}

function publicStreet(batch,plan,entryX) {
  const {cols,rows}=plan, curb=rows-4
  groundRect(batch,'asfalto',0,curb,cols,rows,-.125)
  groundRect(batch,'pedra',0,curb-2,cols,curb,-.051,'#d4d1bd')
  const slabs=Math.ceil(cols/1.55)
  for(let i=0;i<slabs;i++){
    const left=i*cols/slabs,right=(i+1)*cols/slabs
    groundRect(batch,'reboco',left+.012,curb-2+.008,right-.012,curb-.13,-.035,i%3?'#ded7c6':'#d7ceba')
    const ramp=Math.abs((left+right)/2-entryX)<1.05
    batch.box('solid',(left+right)/2,-.14,curb-.06,right-left-.018,ramp?.074:.137,.13,'#bbb4a5')
  }
  // Sidewalk expansion joints, precast curb and a pair of slotted drains.
  for(const x of [entryX+2.2,cols-3.7]){
    batch.box('metal',x,-.124,curb+.14,.65,.022,.22,'#525b55')
    for(let i=0;i<9;i++) batch.box('solid',x-.26+i*.065,-.102,curb+.14,.027,.003,.145,'#29382e')
  }
  for(let x=1;x<cols-1;x+=3.2) if(Math.abs(x-entryX)>1.8)
    groundRect(batch,'solid',x-.69,curb+1.96,x+.69,curb+2.044,-.119,'#bbaa79')
  for(let z=curb+.28;z<rows-.25;z+=.56)
    groundRect(batch,'solid',entryX-.77,z,entryX+.77,z+.255,-.118,'#c8c5b4')
}

function landscapingFits(plan,x,z,rx,rz) {
  return plan.rooms.every(r=>x+rx<=r.x || x-rx>=r.x+r.w || z+rz<=r.y || z-rz>=r.y+r.h)
}

function pathLight(batch,x,z) {
  batch.box('metal',x,GRASS,z,.11,.47,.11,'#535f52')
  batch.box('solid',x,.413,z,.103,.081,.103,'#edddaf')
  batch.box('metal',x,.494,z,.14,.025,.14,'#586358')
}

function approach(batch,plan,door,entryX) {
  if(!door)return
  const v=door.axis==='v'
  const outdoor=plan.byCode.get(plan.cells.get(door.before.join(':')))?.outdoor
  const s=outdoor?-1:1
  const tx=door.x+(v?0:.5),tz=door.y+(v?.5:0)
  const landingX=tx+(v?s*.45:0), landingZ=tz+(v?0:s*.45)
  batch.box('pedra',landingX,GRASS,landingZ,v?.9:1.28,-GRASS+.01,v?1.28:.9,'#e9dcc4')
  const end=plan.rows-6
  if(v && tz<end && s<0){
    const width=Math.abs(landingX-entryX)
    if(width>.4)batch.box('pedra',(landingX+entryX)/2,GRASS,landingZ,width+.58,.072,1.04,'#edddc1')
    const steps=Math.max(1,Math.ceil((end-landingZ)/.76))
    const dz=(end-landingZ)/steps
    for(let i=0;i<steps;i++)batch.box('pedra',entryX,GRASS,landingZ+(i+.5)*dz,1.06,.069,dz-.07,'#ede0c8')
    for(let i=0;i<2;i++)pathLight(batch,entryX-.79,landingZ+.8+i*2.0)
  }
}

export function addLandscape(batch,plan) {
  preparePlants(batch)
  const random=gardenRandom(91837)
  const {cols,rows}=plan, lawnEnd=rows-6
  // Open the lawn under the water. The bank connects this square hole to the
  // irregular shoreline; the water surface is 14 cm below the finished floor.
  batch.box('solid',cols/2,-.63,rows/2,cols,.15,rows,'#817562')
  batch.box('reboco',cols/2,-.50,rows/2,cols,.355,rows,'#bda98b')
  groundRect(batch,'gramado',0,0,cols,5,GRASS)
  groundRect(batch,'gramado',0,9,cols,lawnEnd,GRASS)
  groundRect(batch,'gramado',0,5,1,9,GRASS)
  groundRect(batch,'gramado',5,5,cols,9,GRASS)
  const water=lake(batch,random)
  const main=plan.doors.find(d=>d.exterior && d.axis==='v' && (d.a==='sala'||d.b==='sala'))
  const entryX=main?main.x-1.54:6.46
  publicStreet(batch,plan,entryX)
  for(const door of plan.doors.filter(d=>d.exterior)) approach(batch,plan,door,door===main?entryX:door.x)
  // The owner's editable plot and all room rectangles remain free of planting.
  for(const [x,z,s,flowers] of [[2.6,2.67,.97,false],[cols-3.0,4.9,1.15,true],[2.48,16.7,1.0,false]]){
    if(!landscapingFits(plan,x,z,1.65*s,1.65*s))continue
    batch.shape('canteiro',batch.templates.round,x,GRASS+.009,z,1.52*s,.038,1.27*s,'#cbc3a6')
    gardenTree(batch,random,x,z,s,flowers)
    for(let i=0;i<6;i++){
      const a=i*TAU/6
      clump(batch,random,x+Math.cos(a)*.60*s,GRASS+.032,z+Math.sin(a)*.47*s,.26+random()*.18,'sword')
    }
  }
  if(landscapingFits(plan,cols-1.68,18.3,1.45,1.45))palm(batch,random,cols-1.68,18.3,.99)
  for(const [x,z,len,depth] of [[3.4,12.2,4.6,1.02],[3.35,lawnEnd-1.55,3.75,1.02],[cols-3.2,1.18,4.7,.88],[cols-2.08,lawnEnd-1.53,2.6,.95]]){
    if(landscapingFits(plan,x,z,len/2+.22,depth/2+.25))planter(batch,random,x,z,len,depth)
  }
  for(const [x,z,s] of [[1.1,9.36,.72],[1.62,9.64,.39],[4.68,4.39,.55],[5.13,4.56,.28],[cols-1.5,16.77,.56]]){
    if(landscapingFits(plan,x,z,s,s))rock(batch,random,x,GRASS,z,s)
  }
  return water
}
