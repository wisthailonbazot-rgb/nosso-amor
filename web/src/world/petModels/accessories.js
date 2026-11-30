import {Vector3} from 'three'
import {color, mix} from './surface.js'

const TAU=Math.PI*2
export function accessories(spec,p,rig,surface,items={}) {
  const b=surface.brush(rig.head,spec.head,spec.size,0)
  const neck=items?.neck, head=items?.head
  if (neck==='pet_coleira' || neck==='pet_gravata') {
    const bow=neck==='pet_gravata'
    const cloth=color(bow?'#377c78':'#994d3c')
    const rows=Array.from({length:25},(_,i)=>{
      const a=i/24*TAU
      return [.73*Math.cos(a),-.65-.25*Math.sin(a),-.30+.87*Math.sin(a),.069,.072]
    })
    b.loft(rows,cloth,{steps:2,sides:8,axis:new Vector3(0,1,0),weights:()=>[rig.head,rig.spine,.42]})
    if (bow) {
      for (const side of [-1,1]) b.loft([[0,-.88,.66,.06,.08],[side*.19,-.87,.71,.13,.11],[side*.36,-.85,.69,.18,.10],[side*.40,-.85,.68,.115,.06]],cloth,{sides:12})
      b.oval([0,-.88,.74],[.11,.115,.10],mix(cloth,p.cream,.20))
    } else {
      b.oval([0,-.98,.67],[.106,.134,.049],color('#daa959'),{shiny:true})
      b.oval([0,-.96,.71],[.038,.046,.012],color('#ffe8a7'))
    }
  }
  if (head==='pet_chapeu') {
    const straw=color('#b88a53')
    const hat=surface.brush(rig.head,[spec.head[0]+.014,spec.head[1]+spec.size[1]*.86,spec.head[2]-.016],[1,1,1],0)
    hat.oval([0,0,0],[.115,.012,.095],straw,{angles:[-.07,0,-.07],sides:24})
    hat.loft([[0,-.008,0,.083,.069],[-.002,.019,0,.077,.066],[-.005,.053,.001,.065,.059],[-.006,.067,.002,.054,.047],[-.006,.067,.0025,.003,.003]],
      t=>t>.12&&t<.41?color('#775039'):mix(straw,p.cream,.25*t),{sides:24,steps:5})
  }
  if (head==='pet_oculos_pet') {
    const [ex,ey,ez,,yaw]=spec.eye
    const forward=.22
    for (const side of [-1,1]) {
      const x=side*(ex+.085), z=ez+forward
      const angles=[0,side*yaw*.74,0]
      b.oval([x,ey,z],[.41,.30,.091],color('#694f3c'),{angles})
      b.oval([x+side*.045,ey,z+.051],[.354,.25,.079],color('#273c3c'),{angles,shiny:true})
      b.loft([[side*(ex+.14),ey+.06,ez+.05,.027,.026],[side*1.04,ey+.075,-.10,.035,.029],[side*.95,ey+.011,-.49,.026,.024]],p.leather,{sides:8})
    }
    b.loft([[-ex*.83,ey+.085,ez+.34,.034,.035],[0,ey+.17,ez+.58,.036,.037],[ex*.83,ey+.085,ez+.34,.034,.035]],color('#9f784c'),{sides:10})
  }
}
