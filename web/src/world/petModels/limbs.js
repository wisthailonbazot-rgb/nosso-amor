import {color, mix, smooth} from './surface.js'

export function legs(s,spec,p,rig,surface) {
  rig.legs = []
  const bird = s==='passaro', rabbit = s==='coelho'
  for (const side of [-1,1]) {
    for (const fore of (bird?[false]:[false,true])) {
      const anchor = fore ? spec.shoulder : spec.hip
      const hip = [anchor[0]*side,anchor[1],anchor[2]]
      const bend = fore || bird ? -1 : 1
      const width = spec.limb
      const [padWidth,h,padLength] = spec.foot
      const w=padWidth*(bird?1:.92), l=padLength*(rabbit||bird?1:.88)
      const footZ = hip[2] + (bird?-.008:fore?.006:rabbit?-.054:-.027)
      const ankle = [hip[0],h,footZ]
      const knee = [hip[0],hip[1]*.59,hip[2]+bend*(rabbit&&!fore?.109:bird?.045:fore?.042:.061)]
      const name = (fore?'dianteira':'traseira')+'.'+side
      const girdle=rig.girdle[(side<0?0:2)+(fore?1:0)]
      const upper = surface.joint('coxa.'+name,girdle,hip)
      const lower = surface.joint('canela.'+name,upper,knee)
      const lowerEnd=!fore && !bird
        ? [hip[0],h+hip[1]*(rabbit?.27:.23),footZ-(rabbit?.053:.037)]
        : ankle
      const hock=lowerEnd===ankle?null:surface.joint('tarso.'+name,lower,lowerEnd)
      const foot = surface.joint('pe.'+name,hock||lower,ankle)
      const angle = (a,b)=>Math.atan2(b[2]-a[2],a[1]-b[1])
      const dist = (a,b)=>Math.hypot(a[1]-b[1],a[2]-b[2])
      rig.legs.push({side,fore,bend,hip,knee,ankle,lowerEnd,girdle,upper,lower,hock,foot,
        a:dist(hip,knee),b:dist(knee,lowerEnd),alpha:angle(hip,knee),beta:angle(knee,lowerEnd)})
      const thigh = !fore && !bird ? (rabbit?1.95:1.37) : 1.14
      function rowBetween(a,b,f,r,depth=r) {
        return [hip[0],a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f,width*r,width*depth]
      }
      const rows = [rowBetween(hip,knee,-.27,thigh*.68),rowBetween(hip,knee,.18,thigh,thigh*1.23),
        rowBetween(hip,knee,.66,thigh*.82,thigh*1.10),rowBetween(hip,knee,1,fore?.76:.9),
        rowBetween(knee,lowerEnd,.42,bird?.56:.75),rowBetween(knee,lowerEnd,.83,bird?.51:.55),rowBetween(knee,lowerEnd,1,.54)]
      // Sink the muscular origin into the flank. The visible contour narrows
      // continuously to the forearm instead of ending in a round shoulder cap.
      rows[0][0]-=side*width*.47
      rows[1][0]-=side*width*.34
      rows[2][0]-=side*width*.12
      if (hock) rows.push(rowBetween(lowerEnd,ankle,.47,.44),rowBetween(lowerEnd,ankle,1,.47))
      const legColor = (t,x,y)=>{
        if (bird) return mix(color('#a17459'),p.cream,.27*t)
        let c = mix(p.base,p.shadow,.2*t)
        if (s==='cachorro') c = mix(c,p.mark,smooth(.40,.60,t+.06*y))
        if (s==='capivara') c = mix(c,p.shadow,smooth(.38,.90,t)*.69)
        if (s==='gato') {
          const bands = smooth(.6,.96,.5+.5*Math.cos(t*25+y*.65))
          c = mix(c,p.shadow,.54*bands*(1-smooth(.66,.84,t)))
          c = mix(c,p.light,smooth(.74,.97,t))
        }
        return c
      }
      surface.brush(upper,[0,0,0]).loft(rows,legColor,{sides:16,steps:3,
        weights:f=>hock && f>5?[lower,hock,smooth(5.2,6.7,f)]:[upper,lower,smooth(2,4,f)]})
      const b = surface.brush(foot)
      const paw = bird ? color('#b88965') : s==='capivara'?mix(p.base,p.shadow,.69)
        :s==='cachorro'?p.mark:s==='dragao'?p.base:p.light
      const length = l*(rabbit&&!fore?1.48:1)
      const splayed=s==='capivara' || s==='dragao'
      const toes=bird?3:splayed?(fore?4:3):4
      if (bird || splayed) b.oval([0,0,length*.35],[w,h,length],paw)
      else b.loft([[0,h*.12,-length*.59,w*.30,h*.48],[0,h*.06,-length*.31,w*.72,h*.85],
        [0,0,length*.12,w*.92,h],[0,-h*.10,length*.64,w,h*.87],
        [0,-h*.21,length*1.03,w*.81,h*.67],[0,-h*.29,length*1.23,w*.42,h*.47],
        [0,-h*.30,length*1.29,w*.09,h*.13]],paw,{power:.85,sides:16,steps:2})
      for (let i=0;i<toes;i++) {
        const spread = (i/(toes-1)-.5)*2
        if (bird || s==='dragao' || s==='capivara') {
          const x = spread*w*(bird?2.8:1.13)
          const z = l*(bird?2.18:1.48)*(1-.17*Math.abs(spread))
          const radius = bird?.008:.012
          b.loft([[spread*w*.38,.001,l*.53,radius*1.45,radius],[x*.65,-h+radius*1.5,z*.83,radius,radius],
            [x,-h+radius,z,radius*.71,radius*.72],[x*1.06,-h+.002,z+.017,.001,.001]],
          t=>mix(paw,s==='dragao'?p.cream:p.leather,smooth(.62,.92,t)),{sides:8,steps:2,furMask:t=>1-smooth(.50,.76,t)})
        } else {
          const digitZ=length*(1.055-.12*Math.abs(spread))
          b.oval([spread*w*.65,-h*.31,digitZ],[w*.275,h*.56,l*.35],paw,{sides:10})
          if(s==='cachorro') b.loft([[spread*w*.65,-h*.41,digitZ+l*.22,.005,.005],
            [spread*w*.68,-h*.47,digitZ+l*.32,.004,.004],[spread*w*.70,-h*.52,digitZ+l*.39,.001,.001]],p.leather,{sides:6,steps:1,furMask:0})
        }
      }
      if (bird) b.loft([[0,0,-.012,.009,.009],[side*.012,-.009,-.047,.007,.006],[side*.017,-.017,-.071,.002,.002]],paw,{sides:8})
    }
  }
}

export function tail(s,spec,p,rig,surface) {
  rig.tail = []
  if (s==='capivara') return
  if (s==='coelho') {
    const bone = surface.joint('cauda.0',rig.spine,[0,.224,-.292])
    rig.tail.push(bone)
    surface.brush(bone).loft([[0,0,.029,.039,.038],[0,.016,-.008,.061,.059],[0,.039,-.047,.063,.064],[0,.059,-.077,.049,.048],[0,.078,-.101,.016,.019],[0,.08,-.107,.003,.003]],p.cream)
    return
  }
  if (s==='passaro') {
    const bone = surface.joint('cauda.0',rig.spine,[0,.26,-.192])
    rig.tail.push(bone)
    const b = surface.brush(bone)
    for (let i=-3;i<=3;i++) {
      const x=i*.025, z=-.265+Math.abs(i)*.016
      b.loft([[x*.3,0,.025,.009,.008],[x*.6,.012,-.06,.026,.011],[x*.91,.032,z*.74,.027,.008],[x,.036,z,.016,.006],[x,.039,z-.016,.002,.002]],
        (t,n)=>mix(mix(p.accent,p.black,.47),p.mark,.52*smooth(.48,.93,Math.abs(n))+.1*t),{sides:10,steps:2})
    }
    return
  }
  const rows = s==='gato'
    ? [[0,.35,-.318,.045],[.013,.363,-.410,.038],[.034,.415,-.493,.032],[.056,.506,-.527,.028],[.070,.613,-.524,.025],[.062,.701,-.495,.020],[.037,.740,-.449,.012],[.015,.740,-.421,.006],[.008,.733,-.407,.001]]
    :s==='cachorro'
    ? [[0,.365,-.328,.050],[.006,.403,-.403,.043],[.012,.468,-.460,.035],[.024,.543,-.489,.027],[.03,.612,-.487,.018],[.035,.668,-.468,.009],[.035,.688,-.457,.001]]
    :[[0,.283,-.273,.083],[.012,.258,-.355,.065],[.032,.218,-.438,.052],[.081,.186,-.505,.04],[.152,.180,-.558,.027],[.224,.199,-.577,.019],[.270,.236,-.562,.009],[.29,.258,-.549,.002]]
  const chain = rows.slice(0,-1).map((r,i)=>{
    const b=surface.joint('cauda.'+i,rig.tail.at(-1)||rig.spine,r.slice(0,3))
    rig.tail.push(b)
    return b
  })
  const last=chain.length-1
  surface.brush(chain[0],[0,0,0]).loft(rows.map(([x,y,z,r])=>[x,y,z,r,r]),(t,x,y)=>{
    if (s==='gato') return mix(p.base,p.shadow,Math.max(.82*smooth(.27,.87,Math.cos(t*32)),smooth(.86,.97,t)))
    if (s==='cachorro') return mix(p.base,p.mark,smooth(.56,.74,t))
    return mix(p.base,p.light,.5*smooth(.12,.83,-y))
  },{sides:18,steps:4,weights:f=>{
    const i=Math.min(Math.floor(f),last)
    return [chain[i],chain[Math.min(i+1,last)],Math.min(f-i,1)]
  }})
}
