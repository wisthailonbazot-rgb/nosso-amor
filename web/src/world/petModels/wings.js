import {Vector3} from 'three'
import {mix, smooth} from './surface.js'

export function wings(s,p,rig,surface) {
  rig.wings=[]
  if (s!=='passaro' && s!=='dragao') return
  for (const side of [-1,1]) {
    const bird=s==='passaro'
    const origin=bird?[side*.109,.345,.044]:[side*.089,.40,.065]
    const wing=surface.joint('asa.'+side,rig.spine,origin)
    const b=surface.brush(wing)
    if (bird) {
      rig.wings.push({side,wing})
      b.loft([[side*.018,-.097,-.282,.003,.006],[side*.035,-.089,-.21,.013,.027],
        [side*.051,-.055,-.118,.027,.058],[side*.052,-.037,-.009,.033,.080],[side*.028,-.018,.047,.030,.063],[0,-.012,.069,.008,.014]],
        (t,x,y)=>mix(p.accent,p.mark,.50*t+.13*y),{sides:24})
      // Overlapping flight feathers and the pale transverse covert bar.
      for (let i=0;i<6;i++) {
        const h=i*.015
        const x=side*(.051+Math.sin(i*.52)*.013)
        const z=-.297+i*.020
        b.loft([[x*.89,h-.091,-.012-i*.002,.010,.020],[x*1.20,h-.095,-.071,.011,.024],
          [x*1.14,h-.111,z*.75,.010,.025],[x*.80,h-.132,z,.007,.012],
          [x*.76,h-.135,z-.010,.002,.002]],(t,n,y)=>{
            const edge=smooth(.57,.95,Math.abs(y))
            const bar=1-smooth(.026,.12,Math.abs(t-.42-i*.011))
            return mix(mix(p.accent,p.black,.42+.27*t),p.cream,.23*edge+.48*bar)
          },{tile:3,sides:12,steps:3})
      }
      continue
    }
    const wristPos=[origin[0]+side*.145,origin[1]+.168,origin[2]-.037]
    const wrist=surface.joint('pulsoAsa.'+side,wing,wristPos)
    rig.wings.push({side,wing,wrist})
    const elbow=[side*.084,.079,-.092]
    const hand=[side*.145,.168,-.037]
    b.loft([[-side*.042,-.042,.014,.034,.039],[side*.006,-.006,.010,.051,.046],
      [side*.043,.042,-.045,.040,.036],[...elbow,.030,.028],[side*.119,.121,-.073,.022,.023],[...hand,.019,.020]],
      t=>mix(p.base,p.shadow,.26*t),{sides:14,steps:2,weights:f=>f<1?[rig.spine,wing,smooth(0,1,f)]:[wing,wrist,smooth(3.5,5,f)]})
    // Five fingers support four membrane bays. Recessed intermediate vertices
    // give each bay a cupped surface and a concave trailing edge.
    const fingers=[[side*.323,.135,-.213],[side*.275,.054,-.269],
      [side*.201,.009,-.304],[side*.115,-.038,-.254],[side*.035,-.033,-.160]]
    for (let i=0;i<fingers.length;i++) {
      const end=fingers[i]
      const flex=i===4?.10:1-i*.10
      const mid=[hand[0]*.54+end[0]*.46,hand[1]*.54+end[1]*.46+.016,hand[2]*.54+end[2]*.46]
      b.loft([[...hand,.013,.013],[...mid,.009,.009],[...end,.003,.003]],
        mix(p.base,p.shadow,.30),{sides:8,steps:3,weights:f=>[wing,wrist,1+(flex-1)*f/2]})
      if (i===fingers.length-1) continue
      const next=fingers[i+1]
      const nextFlex=i===3?.10:flex-.10
      const base=mix(p.accent,p.mark,.30)
      for(const dorsal of [-1,1]) {
        b.patch(8,5,(u,v)=>{
          const arch=Math.sin(Math.PI*u), span=Math.max(.008,v)
          const point=hand.map((n,k)=>n+span*((1-u)*end[k]+u*next[k]-n))
          point[1]+=.017*Math.sin(Math.PI*v)+.018*arch*v
          point[2]+=.035*arch*v*v
          const camber=.021*Math.sin(Math.PI*v)*arch
          const thickness=.0052*Math.sin(Math.PI*v)*arch
          point[0]+=side*(camber+dorsal*thickness)
          const tendon=(1-arch)**3
          const tint=mix(base,p.base,.48*(1-v)+.34*tendon)
          return {point:new Vector3(...point),tint:mix(tint,p.shadow,.11*(dorsal<0)+.14*v),
            weights:[wing,wrist,1-v*(1-(flex+(nextFlex-flex)*u))],furMask:0}
        },{flip:(side*dorsal)<0})
      }
    }
    // Proximal web fans from the innermost digit into the thoracic flank.
    const inner=fingers.at(-1)
    b.patch(7,5,(u,v)=>{
      const medial=[side*(.016+.012*v),-.018-.048*v,.009-.203*v]
      const outer=hand.map((n,k)=>n+v*(inner[k]-n))
      const point=medial.map((n,k)=>n+u*(outer[k]-n))
      point[0]+=side*.016*Math.sin(Math.PI*u)*Math.sin(Math.PI*v)
      const wristWeight=(1-v*.90)*u
      return {point:new Vector3(...point),tint:mix(p.base,p.accent,.10+.48*u),
        weights:u<.23?[rig.spine,wing,smooth(0,.23,u)]:[wing,wrist,wristWeight],furMask:0}
    },{flip:side<0})
    surface.brush(wrist).loft([[0,0,0,.012,.01],[side*.009,.02,.008,.009,.008],[side*.011,.034,.001,.001,.001]],p.cream,{sides:9})
  }

  if (s==='dragao') {
    const b=surface.brush(rig.spine,[0,0,0])
    for (const [z,y,h] of [[-.27,.404,.043],[-.179,.421,.054],[-.085,.42,.060],[.012,.456,.064],[.102,.484,.057],[.178,.501,.047]]) {
      b.loft([[0,y-.012,z,.016,.035],[0,y+.012,z-.005,.019,.034],[0,y+h,z-.023,.007,.014],[0,y+h+.008,z-.032,.001,.001]],
        t=>mix(p.shadow,p.accent,.35+.45*t),{sides:10})
    }
  }
}
