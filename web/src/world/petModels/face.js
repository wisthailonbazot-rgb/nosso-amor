import * as THREE from 'three'
import {color, mix, smooth} from './surface.js'

import {skullWidthAt} from './anatomy.js'
import {makeEyes} from './eyes.js'

const Z = new THREE.Vector3(0,0,1)
const worldPoint = (spec,p) => spec.head.map((v,i)=>v+p[i]*spec.size[i])

function makeEars(s,spec,p,rig,surface) {
  rig.ears = []
  if (s === 'passaro') return
  for (const a of [-1,1]) {
    const anchor = s==='cachorro' ? [.86,.43,-.34] : s==='capivara' ? [.74,.65,-.41] : [.62,.69,-.30]
    const pos = worldPoint(spec,[a*anchor[0],anchor[1],anchor[2]])
    const ear = surface.joint('orelha.'+a,rig.head,pos)
    rig.ears.push(ear)
    const b = surface.brush(ear)
    if (s==='dragao') {
      b.loft([[0,-.014,.004,.038,.042],[a*.009,.022,-.014,.034,.032],[a*.023,.062,-.044,.023,.022],[a*.04,.096,-.079,.012,.011],[a*.039,.118,-.103,.001,.001]],
        t=>mix(p.shadow,p.cream,.35+t*.6),{sides:14})
      continue
    }
    if (s==='cachorro') {
      b.loft([[-a*.012,.009,.008,.042,.027],[a*.018,-.005,0,.074,.031],[a*.039,-.057,-.006,.085,.034],[a*.046,-.121,-.015,.082,.029],[a*.053,-.18,-.03,.057,.023],[a*.052,-.198,-.032,.014,.009]],
        (t,x,y)=>mix(p.accent,p.black,.29+.38*t+.15*y),{axis:Z,steps:4,sides:22})
      continue
    }
    if(s==='gato') {
      // A cupped anterior surface and a full convex back share one helix.
      // Leave the lip proud on the outer edge and fold it toward the meatus.
      const rows=[[-a*.009,-.032,-.004,.059,.034],[0,-.003,.002,.070,.040],
        [a*.009,.032,-.004,.063,.038],[a*.025,.076,-.015,.046,.030],
        [a*.035,.111,-.023,.024,.018],[a*.039,.132,-.022,.007,.008],[a*.038,.136,-.020,.001,.002]]
      const skin=mix(p.rose,p.cream,.17)
      b.loft(rows,(t,x,y)=>{
        const cup=smooth(.32,.82,-y)*smooth(.10,.27,t)*(1-smooth(.81,.98,t))
        const bottom=Math.exp(-(((t-.30)/.17)**2)-((x*a+.13)/.44)**2)
        return mix(mix(p.base,p.shadow,.20*t),mix(skin,p.leather,.58*bottom),cup*.93)
      },{direction:new THREE.Vector3(0,1,0),sides:28,steps:3,sculpt:(pt,row,x,y,t)=>{
        const front=smooth(.03,.55,-y),height=smooth(.09,.28,t)*(1-smooth(.77,.98,t))
        const roll=Math.exp(-(((Math.abs(x)-.77)/.16)**2))
        pt.z+=front*height*(.008*roll-Math.min(.041,row[4]*1.34)*(1-x*x)**2)+a*x*.012*(1-t)
      },furMask:(t,x,y)=>1-smooth(.22,.73,-y)*smooth(.13,.29,t)*(1-smooth(.78,.96,t))})
      b.loft([[a*.052,-.005,.011,.014,.015],[a*.048,.012,.023,.013,.011],
        [a*.038,.027,.025,.009,.007],[a*.027,.032,.021,.002,.003]],
        t=>mix(p.base,skin,.23+.49*t),{sides:10,steps:2,furMask:.3})
      for(let i=0;i<5;i++) {
        const x=a*(.047-i*.0014),y=.025+i*.007
        b.loft([[x,y,.015,.0011,.0011],[x-a*.007,y+.006,.020,.0007,.0007],
          [x-a*(.014+i*.001),y+.010-i*.001,.019,.00015,.00015]],mix(p.cream,p.base,.34),{sides:4,steps:1,furMask:0})
      }
      continue
    }
    const rows = s==='coelho'
      ? [[0,-.033,0,.042,.038],[a*.006,.047,-.012,.043,.036],[a*.015,.131,-.027,.046,.029],[a*.03,.218,-.035,.042,.023],[a*.037,.273,-.038,.030,.018],[a*.04,.306,-.033,.004,.005]]
      : [[0,-.015,0,.023,.017],[a*.008,.006,0,.032,.019],[a*.015,.029,.002,.031,.014],[a*.016,.047,.003,.019,.009],[a*.013,.055,.004,.003,.003]]
    b.loft(rows,(t,x,y)=>{
      const inside = smooth(.46,.86,-y)*smooth(.1,.26,t)*(1-smooth(.76,.95,t))
      const outer = mix(p.base,p.shadow,s==='coelho'?.22*smooth(.75,.94,t):.28*t)
      const pinna=mix(p.rose,p.shadow,(1-smooth(.15,.67,t))*(s==='gato'?.56:.29))
      return mix(outer,s==='capivara'?p.leather:pinna,inside*.91)
    },{sides:24,steps:5,furMask:(t,x,y)=>1-smooth(.42,.75,-y)*smooth(.09,.25,t)*(1-smooth(.80,.96,t))})
  }
}

function mammalMuzzle(s,spec,p,rig,surface) {
  const head=surface.brush(rig.head,spec.head,spec.size)
  const oral=surface.brush(rig.jaw,spec.head,spec.size,0)
  const dog=s==='cachorro',rabbit=s==='coelho'
  const tip=dog?1.467:rabbit?1.115:1.14
  const base=dog?p.mark:mix(p.base,p.cream,.79)
  // Chin and lower lip form one tapered mandible underneath the skull.
  // Its posterior half remains inside the cheeks when the mouth opens.
  const jawSections=[[0,-.40,.27,.25,.19],[0,dog?-.41:-.47,.50,dog?.52:.41,.23],[0,dog?-.43:-.48,.71,dog?.485:.41,.21],
    [0,dog?-.416:-.465,dog?1.06:.93,dog?.41:.33,dog?.148:.130],[0,dog?-.37:-.413,tip-.09,dog?.32:.19,.085],
    [0,dog?-.355:-.415,tip-.035,.045,.045]]
  if(dog) for(const row of jawSections) {row[1]+=.033;row[3]*=.90}
  rig.jaw.userData.floorSections=jawSections.map(([,y,z,w,h])=>[
    (y+.36)*spec.size[1],(z-.30)*spec.size[2],w*spec.size[0],h*spec.size[1],
  ])
  oral.loft(jawSections,(t,x,y)=>mix(base,p.leather,smooth(.50,.93,y)*smooth(.38,.62,t)*.86),
    {sides:24,direction:Z})
  if (dog) oral.oval([0,-.323,1.22],[.23,.050,.163],mix(p.rose,p.leather,.24),{furMask:0})
  rig.snout=surface.joint('nariz',rig.head,worldPoint(spec,[0,-.14,tip-.10]))
  const gloss=surface.brush(rig.snout,spec.head,spec.size,0)
  // Bare nose leather is broader at its dorsal edge. The medial groove meets
  // the two lip margins rather than dividing the muzzle into round pads.
  const nwidth=dog?.285:rabbit?.148:.185
  const ny=dog?-.025:rabbit?-.12:-.095
  gloss.loft([[0,ny+.015,tip-.10,nwidth*.88,.078],[0,ny+.018,tip-.042,nwidth,.112],
    [0,ny,tip+.025,nwidth*.91,.092],[0,ny-.02,tip+.05,nwidth*.53,.059],[0,ny-.034,tip+.059,.013,.014]],
    dog?p.leather:mix(p.rose,p.leather,rabbit?.19:.38),{power:.87,shiny:true,direction:Z,sides:24,sculpt:(pt,row,nx,ny)=>{
      pt.x*=.65+.35*(ny+1)*.5
      pt.y=row[1]+(pt.y-row[1])*(dog?1.43:1.04)-.038*Math.max(0,-ny)*(1-Math.abs(nx))
    }})
  rig.whiskers=[]
  for (const a of [-1,1]) {
    const vibrissae=surface.joint('vibrissas.'+a,rig.head,worldPoint(spec,[a*.47,-.26,.85]))
    rig.whiskers.push(vibrissae)
    const whiskerBrush=surface.brush(vibrissae,spec.head,spec.size,0)
    if (!rabbit) gloss.oval([a*nwidth*.53,ny+.031,tip+.044],[nwidth*.23,.021,.012],color('#29201d'),{shiny:true,sides:12,angles:[0,a*.18,a*.17]})
    const crease=mix(base,p.leather,.63)
    head.loft([[0,-.28,tip-.004,.007,.008],[a*.15,-.34,tip-.043,.009,.008],
      [a*(dog?.34:.35),-.37,tip-.10,.010,.010],[a*(dog?.45:.48),-.36,tip-.21,.002,.002]],crease,{sides:7,furMask:0})
    const count=dog?3:5
    for(let i=0;i<count;i++) {
      const z=(dog?1.18:.92)-i*.042
      const y=-.235-.056*(i%2)
      const wx=skullWidthAt(s,spec,spec.head[1]+y*spec.size[1],spec.head[2]+z*spec.size[2])
      const x=wx/spec.size[0]
      head.oval([a*x,y,z],[.019,.013,.017],mix(p.shadow,p.black,.35),{furMask:0})
      const length=dog?.36:rabbit?.79:.97
      const baseX=a*x
      whiskerBrush.loft([[baseX,y,z,.007,.007],
        [baseX+a*length*.38,y+.036*(i-2),z+.053-i*.011,.007,.006],
        [baseX+a*length*.73,y+.068*(i-2)-.015,z+.067-i*.045,.004,.004],
        [baseX+a*length,y+.092*(i-2)-.087,z+.044-i*.076,.001,.001]],mix(p.cream,p.shadow,.33),
        {sides:5,steps:2,furMask:0})
    }
  }
  gloss.loft([[0,ny-.025,tip+.050,.006,.008],[0,-.20,tip+.028,.007,.006],[0,-.28,tip-.004,.005,.006]],p.leather,{sides:6})
}

export function face(s,spec,p,rig,surface) {
  const head=surface.brush(rig.head,spec.head,spec.size)
  const jawPos=worldPoint(spec,[0,-.36,.30])
  rig.jaw=surface.joint('mandibula',rig.head,jawPos)
  const jaw=surface.brush(rig.jaw,spec.head,spec.size,0)
  if(s==='passaro') {
    const horn=color('#d2a36e'), seam=color('#795439')
    const naris=(t,ny)=>Math.hypot((t-.405)/.085,(ny-.64+.58*(t-.405))/.29)
    head.loft([[0,-.075,.72,.31,.21],[0,-.065,.88,.355,.24],[0,-.09,1.06,.302,.185],
      [0,-.138,1.24,.169,.103],[0,-.176,1.40,.012,.014]],
      (t,x,y)=>{
        const rim=naris(t,y)
        const keratin=mix(horn,seam,.13*t+.60*smooth(.60,.98,-y))
        return mix(keratin,p.black,.93*(1-smooth(.52,.90,rim)))
      },{power:.76,sides:40,steps:7,direction:Z,furMask:0,sculpt:(pt,row,nx,ny,t)=>{
        if(ny<0) pt.y=row[1]+(pt.y-row[1])*.43-.042
        const d=naris(t,ny)
        const pit=.037*Math.exp(-1.6*d*d)-.005*Math.exp(-(((d-1)/.28)**2))
        pt.x-=Math.sign(nx)*pit*.7
        pt.y-=pit*.7
      }})
    jaw.loft([[0,-.22,.73,.25,.12],[0,-.228,.91,.31,.099],[0,-.211,1.12,.225,.072],
      [0,-.21,1.32,.078,.044],[0,-.184,1.37,.008,.008]],(t,x,y)=>mix(seam,horn,.38-.18*y),{direction:Z})
    for(const a of [-1,1]) {
      const z=.82,y=-.188
      const corner=skullWidthAt(s,spec,spec.head[1]+y*spec.size[1],spec.head[2]+z*spec.size[2])/spec.size[0]
      head.loft([[a*(corner+.006),y+.025,z-.013,.009,.012],[a*corner,y,z,.023,.020],
        [a*.34,-.193,.96,.020,.014],[a*.245,-.195,1.08,.009,.009],[a*.11,-.187,1.29,.003,.004]],
        t=>mix(seam,horn,.36*(1-t)),{sides:7,steps:2,furMask:0})
    }
  } else if(s==='capivara'||s==='dragao') {
    const dragon=s==='dragao', muzzle=mix(p.base,p.leather,dragon?.22:.57)
    jaw.loft([[0,-.36,.04,.36,.22],[0,-.41,.39,dragon?.62:.80,.28],
      [0,-.45,.73,dragon?.57:.76,.26],[0,-.40,1.00,dragon?.48:.61,.17],
      [0,-.355,dragon?1.17:1.12,.23,.067],[0,-.34,dragon?1.19:1.14,.03,.024]],
      (t,x,y)=>mix(p.light,muzzle,smooth(.08,.82,t)*.61),{direction:Z,power:.80})
    for(const a of [-1,1]) {
      if(dragon) {
        const lip=[[1.20,-.33],[1.05,-.37],[.92,-.39],[.78,-.36],[.65,-.25]].map(([z,y],i)=>{
          const x=skullWidthAt(s,spec,spec.head[1]+y*spec.size[1],spec.head[2]+z*spec.size[2])/spec.size[0]
          const radius=i===4?.003:.011
          return [a*(x+.004),y,z,radius,radius]
        })
        head.loft(lip,mix(muzzle,p.leather,.47),{sides:7,furMask:0})
        const horn=mix(p.base,p.shadow,.36)
        for(const [y,z,w] of [[-.045,-.24,.22],[-.25,-.16,.17]]) {
          const x=skullWidthAt(s,spec,spec.head[1]+y*spec.size[1],spec.head[2]+z*spec.size[2])/spec.size[0]
          head.loft([[a*(x-.05),y,z,w*.48,w],[a*(x+.03),y-.012,z-.145,w*.46,w*.81],
            [a*(x+.12),y+.02,z-.31,w*.28,w*.47],[a*(x+.19),y+.074,z-.46,.013,.015]],
            t=>mix(p.base,horn,t),{sides:12,steps:3,furMask:0})
        }
      } else {
        for(let i=0;i<5;i++) {
          const y=-.12-i*.056,z=1.025-i*.043
          const x=skullWidthAt(s,spec,spec.head[1]+y*spec.size[1],spec.head[2]+z*spec.size[2])/spec.size[0]
          head.loft([[a*x,y,z,.008,.008],[a*(x+.22),y+.012*(i-2),z+.06,.006,.006],
            [a*(x+.49+.03*(i%2)),y-.04+i*.014,z+.08-i*.087,.002,.002]],mix(p.cream,p.shadow,.44),{sides:5,steps:2,furMask:0})
        }
      }
    }
  } else mammalMuzzle(s,spec,p,rig,surface)
  makeEyes(s,spec,p,rig,surface)
  makeEars(s,spec,p,rig,surface)
}
