import {Vector3} from 'three'
import {facialScales} from './coat.js'
import {color, mix, smooth} from './surface.js'

// Body rings run rump to shoulder: depth, height, half-width, half-height.
// The leg anchors lie inside these rings. The head origin is the skull center.
const Z = new Vector3(0,0,1)
export const anatomy = {
  gato: {
    colors: ['#f2a03d','#8d8d97','#3a3340','#f0ebe2'],
    body: [[-.39,.325,.006,.012],[-.335,.335,.12,.135],[-.23,.334,.151,.166],[-.09,.326,.129,.13],[.055,.335,.133,.142],[.16,.355,.13,.155],[.22,.383,.1,.124],[.255,.403,.048,.07]],
    head: [0,.48,.277], size: [.148,.138,.14], eye: [.65,.19,.62,.031,.61],
    hip: [.091,.323,-.238], shoulder: [.087,.335,.15], foot: [.052,.038,.074], limb: .047,
  },
  cachorro: {
    colors: ['#c98a4b','#6b4a2f','#e8dcc6','#3a3340'],
    body: [[-.41,.324,.01,.02],[-.35,.345,.123,.145],[-.235,.347,.16,.161],[-.09,.35,.135,.132],[.055,.343,.154,.171],[.17,.354,.158,.188],[.235,.397,.122,.151],[.274,.43,.08,.098]],
    head: [0,.508,.295], size: [.158,.137,.204], eye: [.74,.18,.37,.027,.86],
    hip: [.102,.335,-.24], shoulder: [.102,.35,.16], foot: [.052,.04,.071], limb: .052,
  },
  coelho: {
    colors: ['#f0ebe2','#c9c4bd','#9c7b62','#3a3340'],
    body: [[-.345,.212,.012,.02],[-.307,.23,.133,.138],[-.21,.243,.192,.204],[-.10,.229,.179,.184],[.04,.225,.143,.147],[.13,.244,.12,.134],[.19,.283,.075,.086]],
    head: [0,.345,.222], size: [.14,.142,.145], eye: [.91,.22,.20,.024,1.18],
    hip: [.115,.246,-.19], shoulder: [.081,.237,.102], foot: [.051,.035,.092], limb: .043,
  },
  capivara: {
    colors: ['#a87b52','#8a6340','#c9a67f','#3a3340'],
    body: [[-.446,.305,.01,.018],[-.4,.306,.132,.143],[-.29,.312,.19,.207],[-.13,.317,.205,.222],[.045,.30,.195,.19],[.175,.304,.173,.17],[.256,.333,.129,.137],[.31,.35,.07,.08]],
    head: [0,.373,.323], size: [.146,.146,.217], eye: [.93,.39,.09,.019,1.24],
    hip: [.122,.283,-.27], shoulder: [.116,.281,.165], foot: [.046,.033,.077], limb: .049,
  },
  passaro: {
    colors: ['#f2c53d','#5bb9e8','#7fd6b0','#e8879b'],
    body: [[-.267,.246,.008,.01],[-.213,.259,.076,.072],[-.117,.263,.136,.122],[-.005,.282,.165,.17],[.09,.316,.151,.17],[.155,.361,.115,.13],[.19,.385,.08,.08]],
    head: [0,.430,.153], size: [.124,.117,.14], eye: [.91,.14,.32,.019,1.12],
    hip: [.068,.208,-.013], foot: [.017,.02,.043], limb: .016,
  },
  dragao: {
    colors: ['#7fd6b0','#6b4fa0','#e8879b','#f2c53d'],
    body: [[-.35,.266,.028,.045],[-.29,.277,.111,.112],[-.21,.291,.146,.135],[-.10,.305,.125,.113],[.055,.322,.146,.15],[.16,.35,.126,.142],[.214,.402,.087,.11],[.25,.443,.065,.08]],
    head: [0,.474,.285], size: [.144,.122,.166], eye: [.79,.25,.43,.026,.87],
    hip: [.097,.28,-.215], shoulder: [.1,.312,.127], foot: [.05,.031,.082], limb: .045,
  },
}

export function palette(species, colors) {
  const defaults = anatomy[species].colors
  const [base, accent, mark, detail] = defaults.map((v,i) => color(colors?.[i] || v))
  const cream = color('#fcf0d9'), black = color('#302523')
  return {base, accent, mark, detail, cream, black,
    shadow: mix(base,black,.47), light: mix(base,cream,.45),
    leather: color('#3b302d'), rose: color('#c28482'), pearl: color('#fffcf3')}
}

// Continuous belly, nape and crown. The head can bob without opening a
// circular joint between the throat and breast.
const birdSections=[
  [.106,-.020,.008,.015],[.135,-.015,.091,.128],[.184,-.013,.138,.190],
  [.242,-.025,.159,.229],[.296,-.012,.157,.230],[.345,.018,.141,.208],
  [.375,.077,.123,.158],[.405,.122,.122,.141],[.443,.150,.128,.137],
  [.475,.150,.119,.130],[.509,.147,.099,.108],[.536,.143,.067,.075],[.553,.140,.004,.005],
]
export function trunk(s, spec, p, rig, brush) {
  if(s==='passaro') {
    const rings=birdSections.map(([y,z,w,d])=>[0,y,z,w,d])
    brush(rig.spine,[0,0,0]).loft(rings,(t,x,back,point)=>{
      const shoulder=(1-smooth(.35,.43,point.y))*smooth(.12,.84,back)
      const breast=(1-smooth(.17,.33,point.y))*(1-smooth(-.3,.8,back))
      const throat=smooth(.29,.40,point.y)*(1-smooth(.42,.49,point.y))*smooth(.22,.80,-back)
      return mix(mix(mix(p.base,p.mark,shoulder*.83),p.cream,breast*.51),p.light,throat*.40)
    },{tile:0,sides:36,steps:4,direction:new Vector3(0,1,0),weights:f=>[rig.spine,rig.head,smooth(4.5,7.5,f)]})
    return
  }
  const rings = spec.body.map(([z,y,w,h]) => [0,y,z,w,h])
  function coat(t,x,y,pt,angle) {
    const countershade = smooth(-.45,.95,-y)
    let c = mix(p.base,p.light,countershade*.8)
    if (s === 'gato') {
      const band = (1 + Math.cos(9*Math.PI*t + y*3 + Math.sin(angle*3)*.6))*.5
      c = mix(c,p.shadow,smooth(.65,.92,band)*smooth(-.55,.25,y)*.42)
    } else if (s === 'cachorro') {
      const saddle = smooth(-.25,.02, y - (.15 + 2.9*(t-.43)**2) + .13*Math.cos(t*16 + x))
      c = mix(c,mix(p.accent,p.black,.69),saddle*.98)
      c = mix(c,p.mark,smooth(.73,.91,t-y*.12))
    } else if (s === 'passaro') {
      c = mix(c,mix(p.accent,p.mark,.38),smooth(-.15,.62,y)*smooth(.94,1,1.87-t))
      c = mix(c,p.cream,.38*countershade)
    } else if (s === 'dragao') {
      c = mix(c,mix(p.light,p.detail,.35),smooth(.15,.73,-y))
    } else if (s === 'dragao' && y>.35) {
      c=mix(c,p.leather,.96*(1-smooth(.49,1.04,dragonNaris(pt))))
    } else if (s === 'coelho') {
      c = mix(c,p.accent,.58*smooth(-.24,.84,y))
    } else {
      c = mix(c,p.shadow,.40*smooth(-.15,.9,y))
      c = mix(c,p.mark,.48*countershade)
    }
    return c
  }
  brush(rig.spine,[0,0,0]).loft(rings,coat,{tile:0,direction:Z,sides:36,steps:5,power:s==='capivara'?.88:1,
    vertexWeights:(f,nx,ny)=>{
      const fore=f>3.5, side=nx<0?0:2
      const segment=fore?rig.ribs:rig.loin
      const bone=rig.girdle[side+(fore?1:0)] || segment
      const flank=smooth(.28,.84,Math.abs(nx))*(1-smooth(.63,.97,ny))
      const weight=(1-smooth(.35,1.9,Math.abs(f-(fore?5.0:2))))*flank*.76
      return [segment,bone,weight]
    }})
  // The neck sleeve follows both spine and skull through a head turn.
  const h = spec.head, r = spec.size
  const z = rings.at(-2)[2]
  brush(rig.spine,[0,0,0]).loft([
    [0,h[1]-r[1]*1.13,z-.105,r[0]*.34,r[0]*.40],
    [0,h[1]-r[1]*.88,z-.052,r[0]*.71,r[0]*.73],
    [0,h[1]-r[1]*.59,z+.005,r[0]*.77,r[0]*.81],
    [0,h[1]-r[1]*.22,h[2]-.025,r[0]*.72,r[0]*.77],
    [0,h[1],h[2],r[0]*.57,r[0]*.55],
  ],(t,x,y)=>mix(p.base,s==='cachorro'?p.mark:p.light,smooth(-.15,.65,-y)*.9),
  {weights:f=>[rig.spine,rig.head,smooth(.65,4,f)]})
}

const skulls = {
  gato: [[-1,-.04,.04,.07],[-.83,.03,.65,.74],[-.49,.06,.91,.94],[-.04,.015,1,.92],[.34,-.015,.92,.77],[.55,-.08,.77,.62],[.74,-.14,.64,.48],[.90,-.215,.60,.37],[1.025,-.24,.445,.26],[1.12,-.16,.23,.17],[1.15,-.16,.045,.055]],
  cachorro: [[-1,0,.07,.07],[-.77,.05,.72,.74],[-.38,.07,.97,.95],[.01,.03,1,.91],[.32,.015,.87,.76],[.46,-.083,.73,.55],[.625,-.14,.602,.435],[.81,-.154,.556,.39],[1.035,-.150,.515,.36],[1.275,-.139,.445,.32],[1.409,-.116,.316,.211],[1.465,-.105,.055,.052]],
  coelho: [[-.91,-.04,.09,.10],[-.76,.035,.67,.68],[-.4,.05,.93,.92],[0,.01,1,.99],[.37,-.06,.88,.80],[.64,-.16,.76,.64],[.83,-.19,.64,.48],[.99,-.24,.48,.33],[1.09,-.22,.27,.18],[1.12,-.21,.07,.07]],
  capivara: [[-1,-.06,.13,.14],[-.73,-.02,.8,.84],[-.31,.06,1,.99],[.07,.04,1,.92],[.40,-.022,.962,.83],[.69,-.070,.945,.773],[.885,-.098,.905,.71],[1.006,-.120,.853,.635],[1.086,-.132,.751,.55],[1.137,-.14,.613,.446],[1.168,-.145,.456,.332],[1.187,-.147,.282,.204],[1.195,-.148,.113,.082],[1.196,-.148,.004,.003]],
  passaro: [[-.97,-.05,.08,.07],[-.76,.02,.66,.69],[-.38,.07,.93,.9],[.05,.045,1,.97],[.44,.02,.90,.84],[.72,-.04,.68,.64],[.91,-.10,.43,.35],[1,-.12,.11,.14]],
  dragao: [[-.98,-.04,.08,.09],[-.7,.02,.77,.76],[-.26,.08,1,.94],[.13,.04,.98,.87],[.49,-.07,.81,.72],[.74,-.12,.65,.51],[1.08,-.17,.62,.4],[1.2,-.15,.44,.29],[1.25,-.15,.06,.05]],
}

// Horizontal section of the same sculpt used to project eyelids onto the
// skull. The lookup is built once; its coordinates stay in skull space.
const profiles={}
function profileFor(s) {
  if (!profiles[s]) {
    const base=s==='passaro'?birdSections:skulls[s]
    const profile=[]
    for(let i=0;i<base.length-1;i++) for(let j=0;j<16;j++) {
      const t=j/16
      const a=base[Math.max(i-1,0)],b=base[i],c=base[i+1],d=base[Math.min(base.length-1,i+2)]
      profile.push(b.map((v,k)=>v+.5*t*((c[k]-a[k])+t*(2*a[k]-5*v+4*c[k]-d[k]+t*(3*v-a[k]-3*c[k]+d[k])))))
    }
    profile.push(base.at(-1))
    profiles[s]=profile
  }
  return profiles[s]
}

function sectionX(s,y,z) {
  const rows=profileFor(s)
  let lo=0,hi=rows.length-1
  while (hi-lo>1) {const mid=(hi+lo)>>1;if(rows[mid][0]<z)lo=mid;else hi=mid}
  const a=rows[lo],b=rows[hi],f=Math.max(0,Math.min(1,(z-a[0])/(b[0]-a[0])))
  const center=a[1]+(b[1]-a[1])*f,w=a[2]+(b[2]-a[2])*f,h=a[3]+(b[3]-a[3])*f
  const exponent=2/(s==='capivara'?.70:s==='dragao'||s==='cachorro'?.84:1)
  return w*Math.max(0,1-Math.abs((y-center)/h)**exponent)**(1/exponent)
}

// Inverse of the head loft chart. Lid skin inherits the pigment on the orbit.
export function socketChart(s,spec,point) {
  const bird=s==='passaro'
  const x=bird?point.x:(point.x-spec.head[0])/spec.size[0]
  const y=bird?point.y:(point.y-spec.head[1])/spec.size[1]
  const z=bird?point.z:(point.z-spec.head[2])/spec.size[2]
  if(s==='capivara'||s==='dragao')return headUV(0,{x,y,z})
  const rows=profileFor(s),axis=bird?y:z
  let lo=0,hi=rows.length-1
  while(hi-lo>1) {
    const mid=(hi+lo)>>1
    if(rows[mid][0]<axis)lo=mid;else hi=mid
  }
  const a=rows[lo],b=rows[hi],f=Math.max(0,Math.min(1,(axis-a[0])/(b[0]-a[0])))
  const w=a[2]+(b[2]-a[2])*f,h=a[3]+(b[3]-a[3])*f,c=a[1]+(b[1]-a[1])*f
  const secondary=bird?c-z:y-c
  const angle=Math.atan2(secondary/h,x/w)/(2*Math.PI)
  return [(angle+1)%1,(lo+f)/(rows.length-1)]
}

export function skullWidthAt(s,spec,y,z) {
  if(s==='passaro') {
    let i=1
    const rows=profileFor(s)
    while(i<rows.length-1 && rows[i][0]<y)i++
    const a=rows[i-1],b=rows[i],t=Math.max(0,Math.min(1,(y-a[0])/(b[0]-a[0])))
    const center=a[1]+(b[1]-a[1])*t,width=a[2]+(b[2]-a[2])*t,depth=a[3]+(b[3]-a[3])*t
    return width*Math.sqrt(Math.max(0,1-((z-center)/depth)**2))
  }
  return sectionX(s,(y-spec.head[1])/spec.size[1],(z-spec.head[2])/spec.size[2])*spec.size[0]
}

export function lowestJaw(s,spec,frame) {
  const m=frame.elements
  let low=Infinity
  for(const [z,y,w,h] of skulls[s]) {
    const center=m[13]+m[5]*y*spec.size[1]+m[9]*z*spec.size[2]
    low=Math.min(low,center-Math.hypot(m[1]*w*spec.size[0],m[5]*h*spec.size[1]))
  }
  return low
}

// One chart through the bridge and the terminal plane, including the poles.
function headUV(t,pt) {
  const z=pt.z+.10,d=Math.abs(pt.x)+Math.abs(pt.y)+Math.abs(z)||1
  const x=pt.x/d,y=pt.y/d
  return z>=0?[.5+.47*x,.5+.47*y]:[.5+.47*Math.sign(x)*(1-Math.abs(y)),.5+.47*Math.sign(y)*(1-Math.abs(x))]
}

function narisRadius(pt) {
  const dx=(Math.abs(pt.x)-.416)/.171
  const dy=(pt.y-.105-.039*dx)/.091
  return Math.hypot(dx,dy)
}

function dragonNaris(pt) {
  const dx=(Math.abs(pt.x)-.377)/.103
  return Math.hypot(dx,(pt.z-1.067-.041*dx)/.074)
}

export function skull(s,spec,p,rig,brush) {
  if(s==='passaro') return
  const b = brush(rig.head,spec.head,spec.size)
  const coat = (t,x,y,pt) => {
    let c = mix(p.base,p.light,smooth(.12,.85,-y)*.8)
    if (s === 'cachorro') {
      const width = .12 + smooth(.48,.9,t)*.36
      c = mix(c,p.mark,(1-smooth(width,width+.12,Math.abs(pt.x)))*smooth(.27,.51,t))
      c = mix(c,p.mark,smooth(.6,.85,t)*smooth(-.24,.6,-y))
    } else if (s === 'gato') {
      c=mix(c,p.shadow,.11*smooth(.48,.96,y)*(1-smooth(.23,.79,t)))
      c = mix(c,p.cream,.86*smooth(.53,.80,t)*smooth(-.58,.40,-y))
    } else if (s === 'passaro') {
      c = mix(c,p.mark,.48*smooth(.2,.8,y)*(1-t))
      c = mix(c,p.cream,.42*smooth(-.1,.7,-y))
    } else if (s === 'capivara') {
      const front=smooth(.53,1.196,pt.z)
      const pad=Math.exp(-2.2*(pt.y+.13)**2-.78*pt.x**2)
      c=mix(c,p.shadow,front*(.23+.47*pad))
      c=mix(c,p.leather,.31*front*pad)
      if(pt.z>1.04) {
        const r=narisRadius(pt)
        c=mix(c,p.leather,.96*(1-smooth(.54,1.07,r)))
        const mouth=-.396+.065*pt.x**2+.034*Math.abs(pt.x)
        const cleft=Math.exp(-(((pt.y-mouth)/.020)**2))*(1-smooth(.46,.73,Math.abs(pt.x)))
        c=mix(c,p.leather,.53*cleft)
      }
    } else if (s === 'coelho') {
      c = mix(c,p.accent,.48*smooth(.15,.9,y)*(1-t))
      c = mix(c,p.cream,.80*smooth(.58,.88,t)*smooth(-.25,.65,-y))
    }
    return c
  }
  b.loft(skulls[s].map(([z,y,w,h])=>[0,y,z,w,h]),coat,{tile:1,direction:Z,sides:s==='capivara'?56:s==='dragao'?48:36,steps:s==='capivara'?6:s==='dragao'?5:4,
    sculpt:s==='capivara'?(pt)=>{
      const front=smooth(1.012,1.14,pt.z), r=narisRadius(pt)
      const inlet=.083*Math.exp(-1.55*r*r)
      const rim=.013*Math.exp(-(((r-1.08)/.30)**2))
      const groove=.010*Math.exp(-((pt.x/.062)**2))*smooth(-.5,-.32,pt.y)*(1-smooth(-.16,.06,pt.y))
      pt.z+=front*(rim-inlet-groove)
    }:s==='cachorro'?(pt,row,x,y)=>{
      const lip=smooth(.40,.69,pt.z)*(1-smooth(1.29,1.45,pt.z))*smooth(.0,.82,-y)
      pt.y-=.123*lip
      pt.x+=.028*x*lip
    }:s==='dragao'?(pt,row,x,y,t)=>{
      const relief=.022*smooth(.52,.84,pt.z)*facialScales(...headUV(t,pt)).raised
      const r=dragonNaris(pt)
      const fold=.014*Math.exp(-(((r-1.03)/.26)**2))-.068*Math.exp(-1.6*r*r)
      pt.y+=relief*y+smooth(.26,.64,y)*fold
      pt.x+=relief*x
    }:undefined,
    projectUV:s==='capivara'||s==='dragao'?headUV:undefined,
    furMask:(t,x,y,pt)=>{
    const [,ey,ez,r]=spec.eye
    const orbit=Math.hypot((pt.y-ey)*spec.size[1],(pt.z-ez)*spec.size[2])
    return .43*smooth(r*.95,r*1.85,orbit)*(1-smooth(.63,.89,t)*.97)
  },power:s==='capivara'?.70:s==='dragao'||s==='cachorro'?.84:1})
}
