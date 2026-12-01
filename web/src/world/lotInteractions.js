export const MAP_OBJECTS = {
  desk: '/nos', frame_couple: '/momentos', frame: '/momentos',
  clock: '/datas', computer: '/chat', console: '/jogos',
  stove: '/jogos/cozinha', wardrobe: '/perfil/avatar', mirror: '/perfil/avatar',
}

export function isLotStreet(plan, x, z) {
  return x >= 0 && x < plan.cols && z >= plan.rows - 4 && z < plan.rows
}

const routineFurniture=new Set(['house_caminha_pet','house_almofada_chao','house_casinha_pet',
  'house_caixa_brinquedos','house_arranhador','house_horta','house_floreira_lavanda','house_canteiro_flores'])
const adoptionFurniture=new Set(['petbowl','petbed','pethouse'])

export function furnitureAction(item,hasPets) {
  if(!hasPets && adoptionFurniture.has(item.shape))return '/pet'
  if(Object.hasOwn(MAP_OBJECTS,item.shape))return MAP_OBJECTS[item.shape]
  return routineFurniture.has(item.code) ? 'routine' : null
}

export function lotPlaces(plan,hasPets=true) {
  const room = plan.byCode.get('sala')
  const corner=room?.items?.find(item=>adoptionFurniture.has(item.shape))
  const garden=hasPets ? {key:'garden',label:'Jardim',name:'Visitar o jardim dos bichinhos',icon:'flower',x:4.7,z:8.7} :
    {key:'adopt',label:'Adotar',name:'Adotar um bichinho',icon:'heart',
      x:room ? room.x+(corner ? corner.col+corner.w/2 : room.w/2) : 4.7,
      z:room ? room.y+(corner ? corner.row+corner.d/2 : room.h/2) : 8.7}
  return [
    ...(room ? [{key:'desk', label:'Caderno', name:'Abrir escrivaninha do casal', icon:'calendar',
      route:'/nos', x:room.x + 1, z:room.y + 1, height:1.15}] : []),
    {...garden,route:'/pet',height:.2},
    {key:'street', label:'Cidade', name:'Ir pela rua até a cidade', icon:'map',
      route:'/cidade', x:7.6, z:plan.rows - 2, height:0.2},
  ]
}

const clamp=(v,min,max)=>Math.max(min,Math.min(v,max))
const contains=(r,p)=>p.x>=r.left && p.x<=r.right && p.y>=r.top && p.y<=r.bottom
const overlaps=(a,b)=>a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top
const pad=(r,n)=>({left:r.left-n,right:r.right+n,top:r.top-n,bottom:r.bottom+n})

// Clip the projected asphalt itself. Even a corner of the road can be visible
// when the pedestrian crossing and the whole road centreline are off screen.
function clipRoad(points,rect) {
  for(const [axis,limit,sign] of [['x',rect.left,1],['x',rect.right,-1],['y',rect.top,1],['y',rect.bottom,-1]]) {
    const next=[]
    let a=points.at(-1)
    for(const b of points) {
      const insideA=(a[axis]-limit)*sign>=0, insideB=(b[axis]-limit)*sign>=0
      if(insideA!==insideB) {
        const t=(limit-a[axis])/(b[axis]-a[axis])
        next.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})
      }
      if(insideB)next.push(b)
      a=b
    }
    points=next
  }
  return points
}

export function streetAnchor(plan,project,crossing,view,controls) {
  if(contains(view,crossing) && !controls.some(r=>contains(r,crossing)))return crossing
  const road=[[0,plan.rows-4],[plan.cols,plan.rows-4],[plan.cols,plan.rows],[0,plan.rows]]
    .map(([x,z])=>project(x,z,0))
  let regions=[view]
  for(const control of controls) {
    regions=regions.flatMap(r=>overlaps(r,control) ? [
      {...r,right:control.left},{...r,left:control.right},
      {...r,bottom:control.top},{...r,top:control.bottom},
    ].filter(b=>b.right>b.left && b.bottom>b.top) : [r])
  }
  let best=null,maxArea=0
  for(const region of regions) {
    const points=clipRoad(road,region)
    if(points.length<3)continue
    let twiceArea=0,x=0,y=0
    for(let i=0;i<points.length;i++) {
      const a=points[i],b=points[(i+1)%points.length]
      twiceArea+=a.x*b.y-a.y*b.x
      x+=a.x;y+=a.y
    }
    if(Math.abs(twiceArea)>maxArea) {
      maxArea=Math.abs(twiceArea)
      best={x:x/points.length,y:y/points.length}
    }
  }
  return best
}

// Try the preferred position, then the nearest available edges. Reserve the
// whole touch target, including its transparent padding.
export function placeMapLabels(labels,view,controls) {
  const bounds=pad(view,-5)
  const occupied=controls.map(r=>pad(r,5))
  const pets=labels.filter(label=>label.body)
  occupied.push(...pets.map(p=>pad(p.body,4)))
  const placed=new Map()
  for(const label of labels) {
    const {x,y,width,height,key}=label
    if(!contains(view,label) || width>bounds.right-bounds.left || height>bounds.bottom-bounds.top)continue
    let preferredX=x-width/2
    if(label.body) {
      const neighbor=pets.find(p=>p!==label && Math.abs(p.y-y)<height && Math.abs(p.x-x)<(width+p.width)/2+6)
      if(neighbor)preferredX=x+(x<neighbor.x || (x===neighbor.x && key<neighbor.key) ? -width-4 : 4)
    }
    const preferredY=y-height-(label.body ? 9 : 0)
    const xs=[preferredX],ys=[preferredY]
    for(const r of occupied) {
      xs.push(r.left-width,r.right)
      ys.push(r.top-height,r.bottom)
    }
    let best=null,score=Infinity
    for(const px of xs)for(const py of ys) {
      const left=clamp(px,bounds.left,bounds.right-width),top=clamp(py,bounds.top,bounds.bottom-height)
      const distance=(left-preferredX)**2+(top-preferredY)**2
      if(distance>=score)continue
      const rect={left,top,right:left+width,bottom:top+height}
      if(occupied.some(r=>overlaps(rect,r)))continue
      score=distance;best=rect
    }
    if(best) {
      placed.set(key,best)
      occupied.push(pad(best,6))
    }
  }
  return placed
}
