import {
 BufferGeometry, DoubleSide, Float32BufferAttribute, LinearMipmapLinearFilter,
 MeshStandardMaterial, NoColorSpace, RepeatWrapping, SkinnedMesh, TextureLoader,
 Uint16BufferAttribute, Vector3,
} from 'three'

// Close views need individual guard hairs along the silhouette. The lot renders
// the same pigment and skeleton without this layer when the pet is a few pixels tall.
const COATS={
 gato:{count:6500,length:.012,width:.00115,seed:73},
 cachorro:{count:6700,length:.015,width:.00125,seed:117},
 coelho:{count:7400,length:.013,width:.00125,seed:181},
 capivara:{count:7000,length:.019,width:.0013,seed:239},
}
let detail=null
function acquireDetail(onReady) {
 if(typeof document==='undefined')return ()=>{}
 if(!detail) {
  const entry={texture:null,users:0,waiters:new Set(),loaded:false}
  detail=entry
  const texture=new TextureLoader().load('/modelos/pelagem/fibra-curta.webp',()=>{
   entry.loaded=true
   for(const accept of entry.waiters)accept(texture)
   entry.waiters.clear()
  },undefined,()=>{entry.waiters.clear()})
  texture.colorSpace=NoColorSpace
  texture.channel=1
  texture.wrapS=texture.wrapT=RepeatWrapping
  texture.minFilter=LinearMipmapLinearFilter
  texture.anisotropy=4
  entry.texture=texture
 }
 const entry=detail
 entry.users++
 if(entry.loaded)onReady(entry.texture)
 else entry.waiters.add(onReady)
 return ()=>{
  entry.waiters.delete(onReady)
  if(--entry.users===0){entry.texture.dispose();if(detail===entry)detail=null}
 }
}

function randomSource(seed) {
 return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return (seed+.5)/4294967296}
}

// The root of a guard hair must take the same blend of joint weights as the
// point on the coat beneath it, especially where the shoulder flexes.
function sampleWeights(attr,vertices,barycentric,indices,weights) {
 const sums=new Map()
 for(let corner=0;corner<3;corner++){
  const vertex=vertices[corner]*4
  for(let slot=0;slot<4;slot++){
   const w=attr.skinWeight.array[vertex+slot]*barycentric[corner]
   if(w<=0)continue
   const bone=attr.skinIndex.array[vertex+slot]
   sums.set(bone,(sums.get(bone) || 0)+w)
  }
 }
 const ordered=[...sums].sort((a,b)=>b[1]-a[1]).slice(0,4)
 const total=ordered.reduce((sum,pair)=>sum+pair[1],0)
 for(let slot=0;slot<4;slot++){
  indices[slot]=ordered[slot]?.[0] || 0
  weights[slot]=ordered[slot] ? ordered[slot][1]/total : 0
 }
}

function sampleGeometry(source,profile) {
 const g=source.geometry,attr=g.attributes,index=g.getIndex()
 const ids=index.array,areas=new Float64Array(index.count/3)
 const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3(),p=new Vector3()
 const side=new Vector3(),tangent=new Vector3()
 let total=0
 for(let f=0;f<areas.length;f++) {
  const i=ids[f*3],j=ids[f*3+1],k=ids[f*3+2]
  a.fromBufferAttribute(attr.position,i);b.fromBufferAttribute(attr.position,j);c.fromBufferAttribute(attr.position,k)
  const bone=source.skeleton.bones[attr.skinIndex.getX(i)]?.name || ''
  // Exclude eyelids, mucosa, ear interiors and accessories when the rig has
  // supplied a coat mask. A separate glossy mesh carries eyes, nose and claws.
  const weight=attr.furMask ? (attr.furMask.getX(i)+attr.furMask.getX(j)+attr.furMask.getX(k))/3 : 1
  const density=/^(iris|olho|mandibula)/.test(bone) ? 0 : weight
  total+=b.sub(a).cross(c.sub(a)).length()*.5*density
  areas[f]=total
 }
 if(!total)return null
 const size=profile.count*4
 const buffers={position:new Float32Array(size*3),normal:new Float32Array(size*3),color:new Float32Array(size*3),
  uv:new Float32Array(size*2),skinIndex:new Uint16Array(size*4),skinWeight:new Float32Array(size*4)}
 const indices=new Uint16Array(profile.count*6)
 const bones=new Uint16Array(4),weights=new Float32Array(4)
 const rand=randomSource(profile.seed)
 const components=['getX','getY','getZ','getW']
 for(let f=0;f<profile.count;f++) {
  const pick=rand()*total
  let lo=0,hi=areas.length-1
  while(lo<hi){const m=(lo+hi)>>1;if(areas[m]<=pick)lo=m+1;else hi=m}
  const i=ids[lo*3],j=ids[lo*3+1],k=ids[lo*3+2]
  const u=Math.sqrt(rand()),v=rand()
  const w0=1-u,w1=u*(1-v),w2=u*v
  const value=(key,comp)=>{const getter=components[comp],at=attr[key];return at[getter](i)*w0+at[getter](j)*w1+at[getter](k)*w2}
  p.set(value('position',0),value('position',1),value('position',2))
  n.set(value('normal',0),value('normal',1),value('normal',2)).normalize()
  const skinVertex=w0>w1 && w0>w2 ? i : w1>w2 ? j : k
  const bone=source.skeleton.bones[attr.skinIndex.getX(skinVertex)]?.name || ''
  const leg=/^(coxa|canela|pe)/.test(bone),ear=bone.startsWith('orelha')
  tangent.set(n.x*.22+(rand()-.5)*.30,leg||ear ? -.95 : -.4,-.90+(rand()-.5)*.22)
  tangent.addScaledVector(n,-tangent.dot(n))
  if(tangent.lengthSq()<.02)tangent.set(1,0,0).addScaledVector(n,-n.x)
  tangent.normalize()
  side.crossVectors(n,tangent).normalize()
  const length=profile.length*(.55+rand()*.95)*(leg ? .65 : ear ? .48 : 1)
  const width=profile.width*(.55+rand()*.85)
  const lift=.20+rand()*.18
  const shade=.96+.08*rand()
  const red=value('color',0)*shade,green=value('color',1)*shade,blue=value('color',2)*shade
  const uv=[value('uv',0),value('uv',1)]
  sampleWeights(attr,[i,j,k],[w0,w1,w2],bones,weights)
  const start=f*4
  let vertex=start
  for(const [along,across,up,light] of [[0,-width,0,.99],[0,width,0,.99],[.56,width*.50,lift*.05,1.01],[1,0,lift*.24,1.035]]) {
   a.copy(p).addScaledVector(tangent,along*length).addScaledVector(side,across).addScaledVector(n,(lift*along+up)*length-.0002)
   a.toArray(buffers.position,vertex*3);n.toArray(buffers.normal,vertex*3)
   buffers.color.set([red*light,green*light,blue*light],vertex*3);buffers.uv.set(uv,vertex*2)
   buffers.skinIndex.set(bones,vertex*4);buffers.skinWeight.set(weights,vertex*4)
   vertex++
  }
  // side = normal × tangent. Winding in the opposite order flips the light
  // on every strand and produces black strokes even on a white rabbit.
  indices.set([start,start+2,start+1,start,start+3,start+2],f*6)
 }
 const result=new BufferGeometry()
 for(const [key,values] of Object.entries(buffers)){
  const Type=key==='skinIndex' ? Uint16BufferAttribute : Float32BufferAttribute
  result.setAttribute(key,new Type(values,key==='uv'?2:key.startsWith('skin')?4:3))
 }
 result.setIndex(new Uint16BufferAttribute(indices,1));result.computeBoundingSphere()
 return result
}

export function addCoatDetail(source,species) {
 const profile=COATS[species]
 if(!profile || !source?.isSkinnedMesh)return ()=>{}
 const geo=sampleGeometry(source,profile)
 if(!geo)return ()=>{}
 const material=new MeshStandardMaterial({
  map:source.material.map,vertexColors:true,roughness:.91,metalness:0,side:DoubleSide,
 })
 const guardHairs=new SkinnedMesh(geo,material)
 guardHairs.name='Pelos de cobertura'
 guardHairs.bind(source.skeleton,source.bindMatrix)
 guardHairs.frustumCulled=false;guardHairs.receiveShadow=true
 source.add(guardHairs)
 const coat=source.material,previous=coat.bumpMap,previousScale=coat.bumpScale
 const previousShader=coat.onBeforeCompile,previousKey=coat.customProgramCacheKey
 const release=acquireDetail(texture=>{
  coat.bumpMap=texture
  coat.bumpScale=species==='capivara' ? .0016 : .00115
  // The same photographic fibres perturb the light and modulate the pigment of
  // the underlying surface. Only fur receives this detail; inner ears, claws
  // and collars keep their own finish. No extra draw call or texture binding.
  coat.onBeforeCompile=function(shader,...args){
   previousShader.call(this,shader,...args)
   shader.vertexShader=shader.vertexShader
    .replace('#include <common>','#include <common>\nattribute float furMask;\nvarying float vCoatMask;')
    .replace('#include <uv_vertex>','#include <uv_vertex>\nvCoatMask = furMask;')
   shader.fragmentShader=shader.fragmentShader
    .replace('#include <common>','#include <common>\nvarying float vCoatMask;')
    .replace('#include <color_fragment>',`#include <color_fragment>
      #ifdef USE_BUMPMAP
        float fibre = texture2D(bumpMap, vBumpMapUv).r;
        diffuseColor.rgb *= 1.0 + clamp((fibre - 0.50)*0.60, -0.16, 0.14)*vCoatMask;
      #endif`)
  }
  coat.customProgramCacheKey=()=> 'casal-pelagem-foto-1'
  coat.needsUpdate=true
 })
 return ()=>{
  guardHairs.removeFromParent();geo.dispose();material.dispose()
  coat.bumpMap=previous;coat.bumpScale=previousScale
  coat.onBeforeCompile=previousShader;coat.customProgramCacheKey=previousKey
  coat.needsUpdate=true;release()
 }
}
