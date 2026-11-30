import * as T from 'three'

const pi=Math.PI
// Continuous perimeter with curved corners and intermediate points on the long
// sides. Aligning rings produces a closed cushion with soft, outward normals.
function outline(w,d,r) {
  r=Math.min(r,w*.44,d*.44)
  const points=[]
  for(const [cx,cz,start] of [[w/2-r,d/2-r,0],[-w/2+r,d/2-r,pi/2],
    [-w/2+r,-d/2+r,pi],[w/2-r,-d/2+r,3*pi/2]]){
    const arc=[]
    for(let i=0;i<=4;i++) {
      const a=start+i*pi/8
      arc.push([cx+r*Math.cos(a),cz+r*Math.sin(a)])
    }
    points.push(arc)
  }
  return points.flatMap((arc,i)=>{
    const last=arc.at(-1),next=points[(i+1)%4][0]
    return [...arc,...[.5].map(t=>[last[0]+(next[0]-last[0])*t,last[1]+(next[1]-last[1])*t])]
  })
}

function cushion(m,{p,w,h,d,paint,seam,rotation=[0,0,0],corner,loft=1}) {
  const rim=Math.min(h*.50,w*.14,d*.18)
  const radius=corner ?? Math.min(d,w)*.15
  const profile=[
    [-.50,.56],[-.47,.83],[-.37,.95],[-.22,.988],[.04,1],
    [.24,.987],[.39,.95],[.465,.85],[.49,.65],[.506,.36],
  ]
  const xyz=[],index=[]
  let n
  for(const [height,fullness] of profile){
    const trim=(1-fullness)*rim*2.7
    // On the crown and underside the last rings roll into the horizontal face.
    const shrink=(fullness<.8 ? fullness+.13 : 1)
    const ring=outline((w-trim)*shrink,(d-trim)*shrink,radius*fullness)
    n=ring.length
    for(const [x,z] of ring){
      const u=2*x/w,v=2*z/d
      const bulge=height>0 ? .025*loft*(1-u*u)*(1-v*v) : 0
      xyz.push(x,height*h+bulge,z)
    }
  }
  for(let j=0;j<profile.length-1;j++)for(let i=0;i<n;i++){
    const a=j*n+i,b=j*n+(i+1)%n,c=a+n,e=b+n
    index.push(a,c,b,b,c,e)
  }
  const lower=xyz.length/3,upper=lower+1,top=(profile.length-1)*n
  xyz.push(0,-h*.50,0,0,h*.507+.026*loft,0)
  for(let i=0;i<n;i++){const b=(i+1)%n;index.push(lower,i,b,upper,top+b,top+i)}
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
  geo.setIndex(index);geo.computeVertexNormals();m.solid(geo,p,paint,rotation)
  if(!seam) return
  const curve=outline(w-.008,d-.008,radius).map(([x,z])=>new T.Vector3(x,h*.085,z))
  const piping=new T.TubeGeometry(new T.CatmullRomCurve3(curve,true,'centripetal'),40,Math.min(.009,h*.041),4,true)
  m.solid(piping,p,seam,rotation)
}

// Envelope sewn at its perimeter. The two faces inflate away from the seam;
// compression is strongest near the corners where the cloth gathers.
function pillow(m,p,w,h,thickness,paint,seam,rotation,tailored=false) {
  const rows=10, cols=12, pos=[],idx=[]
  const q=new T.Quaternion().setFromEuler(new T.Euler(...rotation))
  function point(u,v,side) {
    const a=1-u*u,b=1-v*v
    const crown=Math.pow(Math.max(0,a*b),tailored?.42:.57)
    const pinch=tailored?.028:.092, cut=.068*(Math.abs(u*v)**5)
    const x=u*w*.5*(1-pinch*b-cut)
    const y=v*h*.5*(1-pinch*a-cut)
    const wrinkles=.075*Math.sin((u-v)*20)*Math.exp(-4*(a+b))
    const button=tailored ? .22*Math.exp(-18*(u*u+(v-.18)**2)) : 0
    return [x,y,side*thickness*.5*(.065+crown*(.94-button)+wrinkles)]
  }
  const count=(rows+1)*(cols+1)
  for(const [layer,side] of [1,-1].entries()){
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      pos.push(...point(i/cols*2-1,j/rows*2-1,side))
      if(i===cols || j===rows)continue
      const a=layer*count+j*(cols+1)+i,b=a+cols+1
      if(side===1)idx.push(a,a+1,b,a+1,b+1,b)
      else idx.push(a,b,a+1,a+1,b,b+1)
    }
  }
  const edge=[]
  for(let i=0;i<cols;i++)edge.push(i)
  for(let j=0;j<rows;j++)edge.push(j*(cols+1)+cols)
  for(let i=cols;i>0;i--)edge.push(rows*(cols+1)+i)
  for(let j=rows;j>0;j--)edge.push(j*(cols+1))
  for(let i=0;i<edge.length;i++){
    const a=edge[i],b=edge[(i+1)%edge.length]
    idx.push(a,a+count,b,b,a+count,b+count)
  }
  const geom=new T.BufferGeometry()
  geom.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geom.setIndex(idx);geom.computeVertexNormals();m.solid(geom,p,paint,rotation)
  const path=edge.map(i=>new T.Vector3(pos[i*3],pos[i*3+1],0))
  m.solid(new T.TubeGeometry(new T.CatmullRomCurve3(path,true),42,.006,4,true),p,seam,rotation)
  if(tailored){
    const at=new T.Vector3(...point(0,.18,1)).applyQuaternion(q).add(new T.Vector3(...p))
    m.ball(at.x,at.y,at.z,.023,.021,.009,seam,rotation,8)
  }
}

async function upholsteredSeat(m,asset,chair) {
  const width=chair?1.31:2.64, arms=chair?.168:.178
  const frame=chair?'fjord':'cognac', cover=chair?'sea':'apricot', seam=chair?'tealwelt':'welt'
  // Original Kenney leg assemblies sit under an inset hardwood rail.
  if(chair)await asset('loungeDesignChair',0,0,0,1.19,1.01,.76,0,{include:['metal']})
  else {
    await asset('loungeSofa',0,.09,0,2.38,.50,.73,0,{include:['wood']})
    for(const sx of [-1,1]) for(const [z,tipZ] of [[-.325,-.34],[.295,.312]]){
      const x=sx*1.14
      m.beam([x+sx*.018,.004,tipZ],[x,.108,z],.038,'walnut',.057,10)
    }
  }
  m.box(0,.153,-.005,width-.12,.078,.834,'walnut',undefined,.027)
  cushion(m,{p:[0,.305,-.004],w:width-.025,h:.278,d:.905,paint:frame,corner:.085})
  // The rear rail is fully upholstered, including the back seen at 180°.
  cushion(m,{p:[0,.667,-.357],w:width-.076,h:.226,d:.705,paint:frame,
    seam,rotation:[1.47,0,0],corner:.071})
  m.armrestCap={x:(width-arms)/2,z:.009,halfWidth:(arms+.040)/2-.027}
  const inner=width-2*arms-.065, count=chair?1:3, pitch=inner/count
  for(let i=0;i<count;i++){
    const x=(i-(count-1)/2)*pitch
    cushion(m,{p:[x,.501,.078],w:pitch-.005,h:.171,d:.763,paint:cover,seam,corner:.077})
    pillow(m,[x,.781,-.211],pitch+.008,.524,.195,cover,seam,[-.166,0,(i%2-.5)*.012],true)
  }
  for(const s of [-1,1]){
    cushion(m,{p:[s*(width-arms)/2,.515,.013],w:arms+.035,h:.407,d:.866,paint:frame,corner:.084})
    cushion(m,{p:[s*(width-arms)/2,.696,.009],w:arms+.040,h:.111,d:.878,paint:cover,seam,corner:.091})
  }
  if(chair) {
    pillow(m,[0,.688,.005],.68,.31,.227,'oat','linen',[-.27,-.055,.038])
  } else {
    for(const [x,angle,color,edge] of [[-.94,-.15,'oat','linen'],[.93,.19,'fjord','tealwelt']]){
      pillow(m,[x,.746,.008],.416,.435,.221,color,edge,[-.255,angle,angle*1.15])
    }
  }
}

function blanketPoint(u,v) {
  const a=Math.abs(u),side=Math.max(0,(a-.88)/.12)*pi/2
  const x=a<.88 ? u*1.095/.88 : Math.sign(u)*(1.095+.146*Math.sin(side))
  const toe=Math.max(0,(v-.9)/.1)*pi/2
  const z=v<.9 ? -.32+v*1.21 : .769+.196*Math.sin(toe)
  const channel=(t,f)=>Math.exp(-((Math.sin(t*pi*f)/.22)**2))
  const stitching=.011*(channel(u+.02,3.4)+channel(v+.06,5))
  const y=.65+.022*(1-u*u)-.132*(1-Math.cos(side))-.125*(1-Math.cos(toe))-stitching
    +.008*Math.sin(u*12+v*5)*(1-v)*(.3+Math.abs(u))
  return [x,y,z]
}

async function bed(m,asset) {
  await asset('bedDouble',0,0,0,2.57,.985,1.96,0,{include:['wood','metal']})
  cushion(m,{p:[0,.455,.035],w:2.40,h:.285,d:1.795,paint:'oat',seam:'linen',corner:.093})
  cushion(m,{p:[0,.685,-.837],w:2.30,h:.080,d:.48,paint:'linen',rotation:[pi/2,0,0],corner:.050})
  for(const [x,tilt] of [[-.58,-.048],[.58,.044]]){
    pillow(m,[x,.683,-.552],1.008,.493,.235,'cream','linen',[-1.48,tilt,tilt*.6])
  }
  // A single continuous quilt curls over both sides and the foot of the mattress.
  // Material bands share vertices at their edges rather than floating above it.
  cushion(m,{p:[0,.581,.267],w:2.35,h:.091,d:1.255,paint:'quilt',corner:.093})
  const bands=[[0,.081,'quiltEdge'],[.081,.636,'quilt'],[.636,.666,'linenStripe'],
    [.666,.693,'throw'],[.693,.709,'linenStripe'],[.709,.906,'throw'],[.906,.922,'linenStripe'],
    [.922,.955,'throw'],[.955,1,'quilt']]
  for(const [v0,v1,paint] of bands){
    const cols=40, rows=Math.max(1,Math.ceil((v1-v0)*36)),pos=[],indices=[]
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      pos.push(...blanketPoint(i/cols*2-1,v0+(v1-v0)*j/rows))
      if(i<cols && j<rows) {
        const a=j*(cols+1)+i,b=a+cols+1
        indices.push(a,b,a+1,a+1,b,b+1)
      }
    }
    const geometry=new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    geometry.setIndex(indices);geometry.computeVertexNormals();m.solid(geometry,[0,0,0],paint)
  }
  for(const v of [0,.078,1]){
    const hem=Array.from({length:45},(_,i)=>blanketPoint(i/22-1,v))
    m.tube(hem,v===0?.021:.009,v===1?'quiltEdge':'quilt',52)
  }
}
async function rug(m,asset) {
  await asset('rugRectangle',0,0,0,2.69,.034,1.72,0,{fabric:'kilim'})
  for(const s of [-1,1])for(let i=0;i<32;i++) {
    const z=(i-15.5)*.049
    const x=s*1.34,tip=s*(1.431+.012*Math.sin(i*3.7))
    m.beam([x,.021,z],[s*1.374,.016,z+.003],.012,'oat',.009,5)
    for(const spread of [-1,1]) m.beam([s*1.37,.016,z+.003],[tip,.009,z+.009*spread+.006*Math.sin(i)],.008,'oat',.004,5)
  }
}
export const upholstery={sofa:(m,asset)=>upholsteredSeat(m,asset,false),
  armchair:(m,asset)=>upholsteredSeat(m,asset,true),bed,rug}
