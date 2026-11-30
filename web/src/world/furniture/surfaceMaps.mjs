// Embedded tileable albedo detail, independent of browser canvas and external images.
import { deflateSync } from 'node:zlib'
import { readFileSync } from 'node:fs'

const size = 128
const tau = 2*Math.PI
function pngChunk(type,data) {
  const body=Buffer.concat([Buffer.from(type,'ascii'),data])
  let checksum=-1
  for(const byte of body) {
    checksum ^= byte
    for(let i=0;i<8;i++) checksum=(checksum>>>1)^((checksum&1)?0xedb88320:0)
  }
  const out=Buffer.alloc(12+data.length)
  out.writeUInt32BE(data.length,0);body.copy(out,4);out.writeUInt32BE((checksum^(-1))>>>0,out.length-4)
  return out
}
function kilimTile() {
  const w=384,h=244,scan=Buffer.alloc((w*3+1)*h)
  const pigments={
    ground:[205,160,122], red:[173,91,65], ink:[61,87,87], oat:[225,206,168], gold:[203,153,79],
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=(x+.5)/w,v=(y+.5)/h
    const edge=Math.min(Math.min(u,1-u)*2.69,Math.min(v,1-v)*1.72)
    let shade=edge<.025?'ink':edge<.047?'oat':edge<.081?'red':edge<.106?'gold':edge<.135?'ink':'ground'
    const localX=((u-.25+.5)% .5)-.25
    const diamond=Math.abs(localX)/.19+Math.abs(v-.5)/.34
    if(diamond<1)shade=diamond>.88?'oat':diamond>.77?'ink':diamond>.64?'red':diamond>.51?'gold':diamond>.32?'oat':'ink'
    const small=Math.abs(((u*8)%1)-.5)*2+Math.abs(Math.abs(v-.5)-.33)*20
    if(edge>.16 && small<.52) shade='red'
    if(edge>.049 && edge<.08 && ((Math.floor(u*65)+Math.floor(v*42))%2===0))shade='oat'
    const grain=.946+.026*Math.cos(x*pi/2)+.022*Math.cos(y*pi/2)+.010*Math.sin(x*15.1+y*63.2)
    const off=y*(w*3+1)+1+x*3
    for(let k=0;k<3;k++)scan[off+k]=Math.round(pigments[shade][k]*grain)
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),
    pngChunk('IDAT',deflateSync(scan,{level:9})),pngChunk('IEND',Buffer.alloc(0))])
}
const pi=Math.PI
function tile(finish) {
  const scan=Buffer.alloc((size+1)*size)
  let seed=6143
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const u=x/size,v=y/size
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    const noise=seed/2**32
    let value
    if(finish==='cloth') {
      const warp=(Math.cos(tau*x/8)+1)*.5,weft=(Math.cos(tau*y/8)+1)*.5
      const over=(Math.floor(x/4)+Math.floor(y/4))%2
      value=249-13*(over?warp:weft)-5*(over?weft:warp)-3*noise
    } else {
      value=248-8*noise-5*(.5+.5*Math.sin(tau*(3*u+2*v)+.8*Math.sin(tau*2*v)))
    }
    scan[y*(size+1)+1+x]=Math.round(value)
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),
    pngChunk('IDAT',deflateSync(scan,{level:9})),pngChunk('IEND',Buffer.alloc(0))])
}
// Existing UVs are in catalog cells. Only actual textile parts use this weave;
// the old cloth palette also supplied paper, small buttons and printed artwork.
const wovenShapes=new Set(['sofa','armchair','bed','bench','chair','puff','petbed',
  'floor_cushion','hammock','clothesline','rug','scratchpost','stool'])
function raster(width, channels, pixels) {
  const header=Buffer.alloc(13),stride=width*channels
  header.writeUInt32BE(width);header.writeUInt32BE(width,4);header[8]=8;header[9]=channels===1?0:2
  const scan=Buffer.alloc((stride+1)*width)
  for(let y=0;y<width;y++)pixels.copy(scan,y*(stride+1)+1,y*stride,(y+1)*stride)
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',header),
    pngChunk('IDAT',deflateSync(scan,{level:9})),pngChunk('IEND',Buffer.alloc(0))])
}

function wovenTile(quilted) {
  const n=128, span=quilted?1.15/6:.14
  const heights=new Float32Array(n*n), grey=Buffer.alloc(n*n), normals=Buffer.alloc(n*n*3)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x/n,v=y/n
    // Slightly uneven yarns cross alternately over and under. A finer helical
    // ply breaks up long highlights when the arm is viewed in grazing light.
    const warp=20*u+.17*Math.sin(tau*(2*v+u))+.10*Math.sin(tau*(4*v-u))
    const weft=24*v+.15*Math.sin(tau*(2*u-v))
    const a=.5+.5*Math.cos(tau*warp),b=.5+.5*Math.cos(tau*weft)
    const over=.5+.5*Math.cos(pi*warp)*Math.cos(pi*weft)
    const yarn=over*a+(1-over)*b
    const ply=Math.cos(tau*(2*warp+weft))*.12
    const slub=Math.sin(tau*(7*u+2*v))*.45+Math.sin(tau*(3*u-5*v))*.35
    let h=.00135*(yarn+.22*a*b+ply)+.00034*slub
    let tone=237+23*(yarn-.5)+7*slub+5*ply
    if(quilted){
      const trough=Math.min(Math.abs(Math.sin(pi*2*(u+v))),Math.abs(Math.sin(pi*2*(u-v))))
      const ditch=Math.exp(-((trough/.14)**2))
      const stitch=.5+.5*Math.cos(tau*22*u)
      h+=.0027*trough-.0016*ditch+.0010*ditch*stitch
      tone+=3*trough-ditch*(12-7*stitch)
    }
    const i=y*n+x
    heights[i]=h;grey[i]=Math.min(255,Math.max(0,Math.round(tone)))
  }
  const height=(x,y)=>heights[((y+n)%n)*n+(x+n)%n]
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const nx=(height(x-1,y)-height(x+1,y))*n/(2*span)
    const ny=(height(x,y-1)-height(x,y+1))*n/(2*span)
    const length=Math.hypot(nx,ny,1),off=3*(y*n+x)
    for(const [k,value] of [nx,ny,1].entries())normals[off+k]=Math.round((1+value/length)*127.5)
  }
  return {map:raster(n,1,grey),normal:raster(n,3,normals)}
}
const woven=wovenTile(false),stitched=wovenTile(true)
const embedded=name=>readFileSync(new URL(name,import.meta.url))
const details=new Map(['cloth','stone'].map(name=>[name,tile(name)]))
details.set('wood',embedded('oak-grain.png'))
details.set('upholstery',woven.map)
const normals=new Map([['wood',embedded('oak-normal.png')],['upholstery',woven.normal],['quilt',stitched.normal]])
details.set('kilim',kilimTile())
details.set('quilt',stitched.map)
export function hasGrain(finish) { return details.has(finish) }

export function embedSurfaces(glb) {
  const bytes=Buffer.from(glb),jsonLength=bytes.readUInt32LE(12),json=JSON.parse(bytes.toString('utf8',20,20+jsonLength))
  const binary=[bytes.subarray(28+jsonLength)]
  let offset=binary[0].length
  function embed(name,png,scale) {
    json.samplers ??= [{magFilter:9729,minFilter:9987,wrapS:10497,wrapT:10497}]
    json.images ??= [];json.textures ??= []
    const bufferView=json.bufferViews.push({buffer:0,byteOffset:offset,byteLength:png.length})-1
    const source=json.images.push({name,mimeType:'image/png',bufferView})-1
    const index=json.textures.push({name,source,sampler:0})-1
    const padding=Buffer.alloc((4-png.length%4)%4)
    binary.push(png,padding);offset+=png.length+padding.length
    if(!scale)return {index}
    json.extensionsUsed ??= []
    if(!json.extensionsUsed.includes('KHR_texture_transform'))json.extensionsUsed.push('KHR_texture_transform')
    return {index,extensions:{KHR_texture_transform:{scale}}}
  }
  for(const mat of json.materials){
    if(mat.name==='cloth' && wovenShapes.has(json.asset.extras.shape)){
      mat.name='upholstery'
      mat.pbrMetallicRoughness.roughnessFactor=.86
    }
    const map=details.get(mat.name)
    if(!map)continue
    const scale=mat.name==='wood'?[1,5]:mat.name==='quilt'?[6,6]:mat.name==='upholstery'?[2,2]:null
    mat.pbrMetallicRoughness.baseColorTexture=embed(mat.name,map,scale)
    const normal=normals.get(mat.name)
    if(normal)mat.normalTexture=embed(mat.name+'-normal',normal,scale)
  }
  json.buffers[0].byteLength=offset
  const metadata=Buffer.from(JSON.stringify(json))
  const jsonPad=Buffer.alloc((4-metadata.length%4)%4,32)
  const jsonSize=metadata.length+jsonPad.length
  const header=Buffer.alloc(20)
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+jsonSize+offset,8)
  header.writeUInt32LE(jsonSize,12);header.write('JSON',16)
  const bin=Buffer.alloc(8)
  bin.writeUInt32LE(offset);bin.write('BIN',4)
  return Buffer.concat([header,metadata,jsonPad,bin,...binary])
}
