import * as THREE from 'three'

const TILE = 192
const SIZE = TILE*2
const TAU = Math.PI*2
const atlases = new Map()
const clamp = n=>Math.max(0,Math.min(1,n))
const smooth = (a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}

// Mirrored paths in circumferential/longitudinal skull UVs. The central V
// meets the two medial brows; the outer limbs return toward each eye.
const crownTracks=[
  [[.025,.564,.008],[.09,.51,.030],[.18,.422,.056],[.26,.367,.063],[.33,.351,.039],[.423,.402,.054],[.51,.477,.064],[.60,.523,.022],[.68,.536,.005]],
  [[.27,.365,.039],[.217,.301,.044],[.16,.22,.030],[.113,.181,.009]],
  [[.47,.426,.031],[.56,.373,.037],[.64,.316,.027],[.65,.286,.007]],
  [[.19,.19,.024],[.24,.15,.033],[.32,.119,.010]],
]
function crownInk(x,t) {
  const side=Math.sign(x), across=Math.abs(x)
  const y=t+side*.018*Math.sin(t*17+across*5)+.005*Math.sin(41*across+7*t)
  let ink=0
  for(const stroke of crownTracks) for(let i=1;i<stroke.length;i++) {
    const [ax,ay,aw]=stroke[i-1],[bx,by,bw]=stroke[i]
    const dx=bx-ax,dy=(by-ay)*2.5
    const px=across-ax,py=(y-ay)*2.5
    const f=clamp((px*dx+py*dy)/(dx*dx+dy*dy))
    const distance=Math.hypot(px-dx*f,py-dy*f)
    const width=aw+(bw-aw)*f
    ink=Math.max(ink,1-smooth(width*.40,width+.012,distance))
  }
  const interruption=1-.74*Math.exp(-(((across-.45-side*.04)/.07)**2)-(((t-.43)/.07)**2))
  return ink*interruption*(.84+.16*Math.sin(29*t+12*across))
}

// Convex scales from two nearest irregular cell centers. Their boundaries
// and highlights stay registered across the entire snout chart.
export function facialScales(u,v) {
  const x=u*20,y=v*20.5, row=Math.floor(y),col=Math.floor(x)
  let first=9,second=9,localY=0,variation=0
  for(let j=row-1;j<=row+1;j++) for(let i=col-1;i<=col+1;i++) {
    let hash=Math.imul(i+37,73856093)^Math.imul(j+41,19349663)
    hash=Math.imul(hash^(hash>>>16),0x45d9f3b)
    const dx=x-i-.5-(j%2)*.37-((hash&255)/255-.5)*.61
    const dy=y-j-.5-(((hash>>>8)&255)/255-.5)*.57
    const d=dx*dx+dy*dy
    if(d<first){second=first;first=d;localY=dy;variation=((hash>>>16)&255)/255}else if(d<second)second=d
  }
  const seam=second-first
  const raised=smooth(.014,.28,seam)*(.82-.20*localY)
  return {raised, pigment:-.13*(1-smooth(.015,.14,seam))+.11*raised*(.35+localY)+.078*(variation-.5)}
}

// Pigmentation belongs to the rest surface. Each quadrant is a continuous
// wrap around trunk, skull, limbs or feathers. No downloads or canvas needed.
function makeAtlas(s) {
  const data = new Uint8Array(SIZE*SIZE*4)
  let seed = 63119
  const random = ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(let tile=0;tile<4;tile++) {
    const pigment = new Float32Array(TILE*TILE)
    const height = new Float32Array(TILE*TILE)
    for(let j=0;j<TILE;j++) {
      const t=j/(TILE-1)
      for(let i=0;i<TILE;i++) {
        const a=i/TILE*TAU, y=Math.sin(a),x=Math.cos(a)
        const wave=Math.cos(5*a+8*t+1.3*Math.sin(13*t))*.5+.5
        let shade=.95+.022*wave+.011*Math.cos(a*12-19*t)
        if(s==='gato' && tile===0) {
          const branch=Math.sin(8*a+4*t)*.32+Math.sin(17*t+.9*y)*.44
          const band=.5+.5*Math.cos(35*t+2.9*y+branch)
          shade-=.37*smooth(.75,.94,band)*smooth(-.63,.22,y)
          shade-=.16*smooth(.75,.96,y)
        } else if(s==='gato' && tile===1) {
          if(y>.32 && t>.10 && t<.64) shade-=.43*crownInk(x,t)*smooth(.32,.70,y)
          const cheek=smooth(.61,.90,Math.abs(x))*smooth(.28,.48,t)*(1-smooth(.63,.83,t))
          shade-=.32*cheek*smooth(.75,.94,.5+.5*Math.cos(y*22+5*t))
        } else if(s==='capivara') {
          shade-=.035*smooth(.45,.95,wave)
        } else if(s==='passaro' && tile===0) {
          const rank=t*24, offset=(Math.floor(rank)%2)*.5
          const barb=(i/TILE*28+offset)%1-.5
          const seam=rank%1-.58-.65*barb*barb
          shade-=.060*(1-smooth(.035,.17,Math.abs(seam)))*(1-smooth(.64,.89,t))
        } else if(s==='passaro' && tile===3) {
          const vane=clamp(Math.abs(x))
          shade-=.12*smooth(.4,.92,.5+.5*Math.cos(t*91+vane*8))
          shade+=.12*(1-smooth(.035,.12,vane))
        } else if(s==='dragao' && tile===1) {
          shade+=facialScales(i/TILE,t).pigment
        } else if(s==='dragao') {
          // Staggered, overlapping scales; fine on the snout, wide across the flanks.
          const row=t*(tile===0?18:14)
          const col=(i/TILE*32+Math.floor(row)%2*.5)%1-.5
          const edge=1-(row%1)-.70*col**2*4
          shade-=.17*(1-smooth(.018,.13,Math.abs(edge)))
          shade+=.10*(1-smooth(.06,.34,Math.abs(edge-.16)))
        }
        pigment[j*TILE+i]=shade
      }
    }
    // Broad tufts overlaid with short, tapered guard hairs. Both endpoints
    // wrap horizontally at the UV seam. Feather striations follow the shaft.
    const coarse=s==='capivara', feather=s==='passaro', reptile=s==='dragao'
    for(let k=0;k<(reptile?1100:15500);k++) {
      const u=random()*TILE,v=random()*TILE
      const length=(coarse?3:1.8)+random()*(feather?8:coarse?10:6)
      const strength=(random()-.49)*(coarse?.73:feather?.46:.52)
      const slope=feather?.44*Math.sin(u/TILE*TAU):.36*Math.sin(u/TILE*TAU*2+v/TILE*8)+.12
      for(let d=0;d<length;d++) {
        const px=u+slope*d+.0036*d*d, py=Math.floor(v+d)
        if(py>=TILE) break
        const ix=Math.floor(px), f=px-ix
        const at=py*TILE+(ix+TILE)%TILE
        const next=py*TILE+(ix+TILE+1)%TILE
        const val=strength*Math.sin((d+.5)/length*Math.PI)
        height[at]+=val*(1-f)
        height[next]+=val*f
      }
    }
    for(let j=0;j<TILE;j++) for(let i=0;i<TILE;i++) {
      const local=j*TILE+i
      const idx=((j+(tile>>1)*TILE)*SIZE+i+(tile%2)*TILE)*4
      const muzzle=coarse && tile===1?1-smooth(.070,.208,Math.hypot(.86*(i/TILE-.5),1.13*(j/TILE-.46))):0
      const value=clamp(pigment[local]+height[local]*(coarse?.42:feather?.33:.42)*(1-.86*muzzle))
      data[idx]=Math.round(255*value)
      data[idx+1]=Math.round(255*clamp(value-.014*(1-value)))
      data[idx+2]=Math.round(255*clamp(value-.06*(1-value)))
      data[idx+3]=255
    }
  }
  const texture=new THREE.DataTexture(data,SIZE,SIZE)
  texture.magFilter=THREE.LinearFilter
  texture.minFilter=THREE.LinearMipmapLinearFilter
  texture.generateMipmaps=true
  texture.colorSpace=THREE.SRGBColorSpace
  texture.needsUpdate=true
  return texture
}

export function acquireCoat(species) {
  let entry=atlases.get(species)
  if (!entry) {
    entry={texture:makeAtlas(species),references:0}
    atlases.set(species,entry)
  }
  entry.references++
  return {texture:entry.texture,release(){
    if (--entry.references===0) {entry.texture.dispose();atlases.delete(species)}
  }}
}

export function atlasUV(tile,u,v) {
  // Half a texel of padding keeps the adjacent quadrant out of the UV seam.
  return [((tile%2)*TILE+.5+u*(TILE-1))/SIZE,((tile>>1)*TILE+.5+v*(TILE-1))/SIZE]
}
