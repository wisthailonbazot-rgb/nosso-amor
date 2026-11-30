import * as THREE from 'three'

export function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function surface(w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  return canvas.getContext('2d')
}

function texture(ctx) {
  const map = new THREE.CanvasTexture(ctx.canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return map
}

function lattice(x, z) {
  let h = Math.imul(x + 321, 374761393) + Math.imul(z + 147, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const mix = (a, b, t) => a + (b - a) * t
const smooth = x => x * x * (3 - 2 * x)

function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z)
  const u = smooth(x - i), v = smooth(z - j)
  return mix(mix(lattice(i, j), lattice(i + 1, j), u),
    mix(lattice(i, j + 1), lattice(i + 1, j + 1), u), v)
}

// A clareira abre no primeiro plano e serpenteia até a porteira.
export function clearing(x, z) {
  const center = 0.42 * Math.sin(z * 0.94) - 0.13 * z
  return Math.abs(x - center) - (1.15 + 0.36 * Math.cos(z * 0.8) + 0.19 * z)
}

export const GROUND = { width: 26, depth: 26, z: 0 }
export function tintTerrain(geometry) {
  const p=geometry.attributes.position, colors=[], tint=new THREE.Color()
  const earth = new THREE.Color('#fff3d8'), moss = new THREE.Color('#a6b27b')
  for (let i=0;i<p.count;i++) {
    const x=p.getX(i), z=-p.getY(i)+GROUND.z
    const edge=clearing(x,z)*1.8+noise(x*2,z*2)*0.8
    tint.copy(earth).lerp(moss,smooth(THREE.MathUtils.clamp(edge,0,1)))
    const fade=smooth(THREE.MathUtils.clamp((12.9-Math.hypot(x,z))/3.4,0,1))
    colors.push(tint.r,tint.g,tint.b,fade)
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,4))
}

export function canopyMap() {
  const ctx=surface(192,192),random=seededRandom(146)
  // Uma ramagem de folhas finas com espaços por onde o céu e o sol atravessam.
  function twig(x,y,angle,length,width,depth) {
    const dx=Math.cos(angle), dy=Math.sin(angle)
    const bend=(random()-0.5)*length*0.25
    ctx.strokeStyle=depth===0?'#807355':'#786b4d'
    ctx.lineWidth=width
    ctx.beginPath()
    ctx.moveTo(x,y)
    ctx.quadraticCurveTo(x+dx*length*.5+dy*bend,y+dy*length*.5,x+dx*length,y+dy*length)
    ctx.stroke()
    for(let j=0;j<7;j++) {
      const t=0.20+j*0.12, side=j%2?1:-1
      const px=x+dx*length*t,py=y+dy*length*t
      const a=angle+side*(0.42+random()*0.58)
      if(depth>0 && j%2===0) {
        twig(px,py,a,length*(0.42+random()*0.23),width*0.58,depth-1)
      } else {
        const l=10+random()*11,w=2.5+random()*2.8
        ctx.save(); ctx.translate(px,py); ctx.rotate(a)
        ctx.fillStyle=['#8e9b5c','#abb477','#b0b97d','#748958','#98ab6b'][Math.floor(random()*5)]
        ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(l*0.48,-w*1.5,l,0)
        ctx.quadraticCurveTo(l*0.52,w,0,0);ctx.fill()
        ctx.strokeStyle='#c3c79490';ctx.lineWidth=0.65
        ctx.beginPath();ctx.moveTo(1,0);ctx.lineTo(l*0.86,0);ctx.stroke()
        ctx.restore()
      }
    }
  }
  twig(97,192,-1.7,145,2.8,2)
  twig(92,169,-2.17,90,2,1)
  twig(96,156,-0.89,90,2,1)
  return texture(ctx)
}

// Silhuetas em planos de neblina dão um horizonte mesmo offline.
export function mountainMap() {
  const ctx = surface(1280, 720)
  const sky = ctx.createLinearGradient(0,0,0,520)
  sky.addColorStop(0, '#87b9c9')
  sky.addColorStop(0.55, '#e3e5ce')
  sky.addColorStop(1, '#f4dcb9')
  ctx.fillStyle = sky
  ctx.fillRect(0,0,1280,720)
  const glow = ctx.createRadialGradient(260,160,1,260,160,250)
  glow.addColorStop(0,'#fff4c5ca')
  glow.addColorStop(1,'#fff3c000')
  ctx.fillStyle = glow
  ctx.fillRect(0,0,1280,720)
  ;['#b0c7bc','#92aea5','#798f7f','#697f66'].forEach((color,layer) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0,720)
    for (let x=0; x<=1280; x+=2) {
      const ridge = noise(x/205, layer * 4) * 81 + noise(x/55, 2+layer) * 18
      ctx.lineTo(x, 190 + layer * 38 + ridge + 27 * Math.sin(x/150 + layer))
    }
    ctx.lineTo(1280,720)
    ctx.fill()
  })
  return texture(ctx)
}

export function contactMap() {
  const ctx = surface(128, 128)
  const g = ctx.createRadialGradient(64,64,0,64,64,64)
  g.addColorStop(0,'rgba(51,37,25,0.64)')
  g.addColorStop(0.45,'rgba(65,49,31,0.41)')
  g.addColorStop(1,'rgba(65,49,31,0)')
  ctx.fillStyle = g
  ctx.fillRect(0,0,128,128)
  return texture(ctx)
}
