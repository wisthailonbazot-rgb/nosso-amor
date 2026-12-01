import { canStep, cellKey, findPath, freeCell } from '../render/housePlan.js'
import { pontosDeInteresse } from '../render/petWander.js'

const clamp = (value,min,max) => Math.max(min,Math.min(max,value))
const paces={gato:[1.18,.49],cachorro:[1.48,.56],coelho:[1.14,.60],capivara:[.86,.56],passaro:[1.1,.64],dragao:[1.02,.67]}
const bedHeight={petbed:.23,floor_cushion:.19}

const distance = (a,b) => Math.abs(a[0]-b[0])+Math.abs(a[1]-b[1])
const turnToward = (from,to,dt) => from + Math.atan2(Math.sin(to-from),Math.cos(to-from)) * Math.min(1,dt*10)

function accessible(plan, cell) {
  const key=cellKey(...cell)
  return plan.cells.has(key) && !plan.occupied.has(key)
}

function crossingCell(walk) {
  const offset=Math.abs(walk.x-walk.cell[0]-.5)+Math.abs(walk.z-walk.cell[1]-.5)
  return offset>.0001 ? walk.route[0] : null
}

function approach(plan, from, candidates, avoid) {
  // Prefer the closest accessible side of a piece. If a wall blocks the
  // nearest approach, try another side before abandoning the destination.
  for (const cell of candidates.sort((a,b) => distance(a,from)-distance(b,from))) {
    if (!accessible(plan,cell)) continue
    const route=findPath(plan,from,cell,avoid)
    if (route.length) return route.slice(1)
  }
  return null
}

function beside(item,room) {
  const x=room.x+item.col,z=room.y+item.row
  const w=item.w || 1,d=item.d || 1
  const cells=[]
  for (let i=0;i<w;i++) cells.push([x+i,z-1],[x+i,z+d])
  for (let i=0;i<d;i++) cells.push([x-1,z+i],[x+w,z+i])
  return cells
}

function routineTarget(plan,walk,routine) {
  const room=plan.byCode.get(routine.room_code)
  if (!room) return null
  const placed=room.items?.find(item => item.col===routine.col && item.row===routine.row)
  if (routine.item_code && placed?.code!==routine.item_code) return null
  const home=freeCell(plan,room.code)
  const cell=Number.isInteger(routine.col) && Number.isInteger(routine.row)
    ? [room.x+routine.col,room.y+routine.row] : home
  if (!cell) return null
  const confirmed=Number.isInteger(routine.approach_col) && Number.isInteger(routine.approach_row)
    ? [[room.x+routine.approach_col,room.y+routine.approach_row]] : null
  const route=approach(plan,walk.cell,confirmed || (placed ? beside(placed,room) : [cell]))
  if (route===null) return null
  const face=[cell[0]+(placed?.w || 1)/2,cell[1]+(placed?.d || 1)/2]
  const action={company:'carinho',rest:'dormir',train:'brincar',forage:'cheirar'}[routine.action] || 'parado'

  const height=routine.action==='rest' && placed && bedHeight[placed.shape]
  const foley = {company:'carinho', rest:'deitar', forage:'forragear',
    train:placed?.code==='house_arranhador' ? 'arranhar' : 'treinar'}[routine.action]
  return {route,action,foley,face,restSpot:height ? {x:face[0],y:height,z:face[1]} : null}
}

function seedFor(pet) {
  let seed=1
  for (const c of String(pet.id ?? pet.name ?? pet.species)) seed=(seed*31+c.charCodeAt(0))>>>0
  return seed || 1
}
function random(walk) {
  walk.seed=(Math.imul(walk.seed,1664525)+1013904223)>>>0
  return walk.seed/4294967296
}

export function createResident(plan,pet,now=0,avoid) {
  const cell=freeCell(plan,pet.room_code,avoid)
  if (!cell) return null
  return {cell,x:cell[0]+.5,z:cell[1]+.5,yaw:Math.PI*.23,route:[],arrival:null,
    sourceRoom:pet.room_code,seed:seedFor(pet),waitUntil:now+.65,trips:0,
    routineId:null,unreachablePlan:null,footDistance:0,action:'parado',travelled:0,restBlend:0,restSpot:null,
    nextGreeting:now+3+(pet.id%6),retryAt:0}
}

function chooseTrip(plan,pet,walk,now,avoid,neighbors) {
  const code=plan.cells.get(cellKey(...walk.cell))
  const room=plan.byCode.get(code)
  if (!room) return
  walk.trips++
  walk.arrival=null
  const interests=pontosDeInteresse(room.items,(c,r)=> c>=0 && r>=0 && c<room.w && r<room.h &&
    accessible(plan,[room.x+c,room.y+r]))
  const stats=pet.stats || {}
  const tired=stats.energy<40 || pet.mood==='sonolento'
  if (interests.length && (tired || walk.trips%3!==0)) {
    const priority=interests.find(i=>(tired && ['dormir','deitar'].includes(i.acao)) ||
      (stats.hunger<45 && i.acao==='comer') || (stats.happiness<40 && i.acao==='brincar'))
    const chosen=priority || interests[Math.floor(random(walk)*interests.length)]
    const matching=room.items.filter(i=>i.code===chosen.code && ![...(neighbors?.values() || [])].some(other=>
      other!==walk && other.arrival?.restSpot?.x===room.x+i.col+i.w/2 && other.arrival?.restSpot?.z===room.y+i.row+i.d/2))
    const item=matching[Math.floor(random(walk)*matching.length)]
    const route=item ? approach(plan,walk.cell,beside(item,room),avoid) : null
    if (route!==null) {
      const face=[room.x+item.col+item.w/2,room.y+item.row+item.d/2]
      const duration=(chosen.dur[0]+random(walk)*(chosen.dur[1]-chosen.dur[0]))/1000
      const height=chosen.acao==='dormir' && bedHeight[item.shape]
      const foley = {dormir:'deitar', deitar:'deitar', cavar:'forragear', cocar:'arranhar',
        comer:pet.species==='coelho' ? 'roer' : null}[chosen.acao]
      walk.arrival={action:chosen.acao,foley,face,duration,restSpot:height ? {x:face[0],y:height,z:face[1]} : null}
      walk.route=route
      walk.waitUntil=now+duration
      return
    }
  }
  const connections=plan.doors.flatMap(d=>d.a===code?[d.b]:d.b===code?[d.a]:[])
  const targetRoom=connections.length && walk.trips%3===0 ? plan.byCode.get(connections[Math.floor(random(walk)*connections.length)]) : room
  for (let i=0;i<7;i++) {
    const cell=[targetRoom.x+Math.floor(random(walk)*targetRoom.w),targetRoom.y+Math.floor(random(walk)*targetRoom.h)]
    if (!accessible(plan,cell) || distance(cell,walk.cell)<1) continue
    const route=findPath(plan,walk.cell,cell,avoid)
    if (route.length>1) {walk.route=route.slice(1);break}
  }
  const pause=['parado','sentar','cheirar']
  walk.arrival={action:tired ? 'dormir' : pause[Math.floor(random(walk)*pause.length)],foley:tired ? 'deitar' : null}
  walk.waitUntil=now+2+random(walk)*3
}

/** Simulation is in cells and seconds. Drawing and sound consume its result. */
export function advanceResident(plan,pet,walk,{now,dt,editing=false,routine=null,onStep,onFoley,avoid,neighbors}) {
  if (!accessible(plan,walk.cell)) {
    const next=createResident(plan,pet,now,avoid)
    if (!next) return false
    Object.assign(walk,next)
  }
  const routineId=routine && String(routine.id ?? routine.started_at)
  if (routineId!==walk.routineId) {
    const crossing=crossingCell(walk)
    walk.routineId=routineId
    walk.unreachablePlan=null
    walk.arrival=null
    walk.route=crossing ? [crossing] : []
    walk.waitUntil=now+.3
  }
  if(walk.sourceRoom!==pet.room_code){
    const crossing=crossingCell(walk)
    const destination=freeCell(plan,pet.room_code,avoid)
    const route=destination && findPath(plan,crossing || walk.cell,destination)
    if(route?.length && !routine){
      walk.route=crossing ? route : route.slice(1)
      walk.arrival=null;walk.waitUntil=now+2
    } else if(!route?.length){
      const next=createResident(plan,pet,now,avoid)
      if(!next)return false
      Object.assign(walk,next)
      walk.routineId=routineId
    }
    walk.sourceRoom=pet.room_code
  }
  if (routine && !walk.arrival && !walk.route.length && walk.unreachablePlan!==plan) {
    const target=routineTarget(plan,walk,routine)
    if (target) { walk.route=target.route;walk.arrival=target }
    else walk.unreachablePlan=plan
  }
  if (walk.route.length && !canStep(plan,walk.cell,walk.route[0])) {
    walk.route=[]
    walk.x=walk.cell[0]+.5;walk.z=walk.cell[1]+.5
    walk.arrival=null
    walk.routineId=null
  }
  const settledSpot=!walk.route.length && walk.arrival?.restSpot
  if(settledSpot)walk.restSpot=settledSpot
  walk.restBlend=clamp(walk.restBlend + dt*(settledSpot ? 1.6 : -2.2),0,1)
  const interaction=pet.reaction==='escovar' ? 'escovar' : pet.reaction==='feliz' ? 'carinho' : null
  const interactionKey=interaction && interaction+'/'+(pet.actionKey ?? '')
  if (interaction && walk.interactionKey!==interactionKey && !editing && !pet.sick) onFoley?.(pet.species,interaction)
  walk.interactionKey=interactionKey
  if (editing || pet.reaction || pet.sick) {
    if (editing && !walk.route.length && walk.arrival) walk.arrival.entered=true
    walk.action=pet.reaction || (pet.sick ? 'doente' : 'parado')
    return true
  }
  if (!walk.route.length && !routine && now>=walk.waitUntil) {
    const friend=now>=walk.nextGreeting && neighbors && [...neighbors.values()].find(other=>
      other!==walk && !other.route.length && canStep(plan,walk.cell,other.cell))
    if(friend){
      walk.arrival={action:pet.species==='passaro'?'chamar':'cheirar',face:[friend.x,friend.z]}
      walk.waitUntil=now+1.3+random(walk)
      walk.nextGreeting=now+18+random(walk)*10
    } else chooseTrip(plan,pet,walk,now,avoid,neighbors)
  }
  const waypoint=walk.route[0]
  if (!waypoint) {
    walk.action=walk.arrival?.action || 'parado'
    if (walk.arrival && !walk.arrival.entered) {
      walk.arrival.entered=true
      if (walk.arrival.foley) onFoley?.(pet.species,walk.arrival.foley)
    }
    const face=walk.arrival?.face
    if (face) walk.yaw=turnToward(walk.yaw,Math.atan2(face[0]-walk.x,face[1]-walk.z),dt)
    return true
  }
  if (avoid?.has(cellKey(...waypoint))) {
    walk.yaw=turnToward(walk.yaw,Math.atan2(waypoint[0]+.5-walk.x,waypoint[1]+.5-walk.z),dt)
    walk.action='parado'
    if(now>=walk.retryAt){
      const alternate=findPath(plan,walk.cell,walk.route.at(-1),avoid)
      if(alternate.length>1)walk.route=alternate.slice(1)
      else if(!routine){walk.route=[];walk.arrival=null;walk.waitUntil=now+.35+random(walk)*.65}
      else if(neighbors){
        // Neither resident can release its cell by moving straight ahead.
        // Leave the approach free, then plan the rest of the routine from the side.
        const facing=[...neighbors.values()].find(other=>other!==walk && other.route.length &&
          distance(other.cell,waypoint)===0 && distance(other.route[0],walk.cell)===0)
        if(facing){
          const [x,z]=walk.cell
          const side=[[x+1,z],[x-1,z],[x,z+1],[x,z-1]].find(cell=>
            !avoid.has(cellKey(...cell)) && canStep(plan,walk.cell,cell))
          if(side){walk.route=[side];walk.arrival=null}
        }
      }
      walk.retryAt=now+.65+random(walk)*.65
    }
    return true
  }
  const dx=waypoint[0]+.5-walk.x,dz=waypoint[1]+.5-walk.z
  const left=Math.hypot(dx,dz)
  const [pace,stride]=paces[pet.species] || paces.gato
  const speed=pace*(routine ? 1.7 : 1)
  const moved=Math.min(left,speed*clamp(dt,0,.12))
  if (left>.00001) {
    walk.x+=dx*moved/left;walk.z+=dz*moved/left
    walk.yaw=turnToward(walk.yaw,Math.atan2(dx,dz),dt)
  }
  walk.action=routine ? 'correr' : 'andar'
  walk.footDistance+=moved
  walk.travelled+=moved
  if (walk.footDistance>=stride) {
    walk.footDistance%=stride
    onStep?.(pet.species)
  }
  if (left-moved<.0001) {
    walk.cell=walk.route.shift()
    if (!walk.route.length) walk.waitUntil=now+(walk.arrival?.duration || 1.6)
  }
  return true
}
