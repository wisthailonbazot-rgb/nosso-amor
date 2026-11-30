const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
const road={x:{cross:[9.5,12.5],middle:11},z:{cross:[7.5,10.5],middle:9}}
export function hasGreen(axis,time){
  const phase=time%24
  return axis==='x' ? phase<9.4 : phase>=12 && phase<21.4
}

// A walker on the pavement waits for a car already committed to the zebra.
export function carOnCrosswalk(walker,cars){
  const next=walker.route[0]
  if(!next)return false
  const [x,z]=next
  const entersHorizontal=(walker.z<8 || walker.z>=10) && z>=8 && z<10
  const entersVertical=(walker.x<10 || walker.x>=12) && x>=10 && x<12
  if(!entersHorizontal && !entersVertical)return false
  const axis=entersHorizontal?'x':'z',station=walker[axis]
  return cars.some(car=>car.axis===axis && Math.abs(car.position-station)<1.005)
}

// Positions include walkers already on a zebra and the next few seconds of
// their official route. Shared walks keep server time; vehicles yield to them.
export function advanceTraffic(cars,people,dt,time,reset=false){
  for(const car of cars){
    const along=car.axis,across=along==='x'?'z':'x',street=road[along]
    const sign=car.dir,front=car.position+sign*.61
    const crossingTaken=center=>people.some(p=>Math.abs(p[along]-center)<.56 && Math.abs(p[across]-car.lane)<.72)
    const entrance=sign>0?street.cross[0]:street.cross[1]
    const occupied=cars.some(c=>c.axis!==along && Math.abs(c.position-road[c.axis].middle)<1.48)
    let clearance=Infinity
    for(const center of street.cross){
      const isEntrance=center===entrance
      const reserved=crossingTaken(center) || (isEntrance && (!hasGreen(along,time) || occupied))
      if(!reserved)continue
      const stop=center-sign*.48,remaining=(stop-front)*sign
      if(remaining>=-.0001)clearance=Math.min(clearance,Math.max(0,remaining))
      else if(reset && (center-car.position)*sign>-.95 && crossingTaken(center)){
        car.position=stop-sign*.61;car.velocity=0;clearance=0
      }
    }
    const target=Math.min(car.speed,Math.sqrt(2*1.15*clearance))
    car.velocity+=clamp(target-car.velocity,-2.8*dt,.78*dt)
    const move=Math.min(clearance,car.velocity*dt)
    car.position+=sign*move
    if(move+1e-8>=clearance)car.velocity=0
    if(car.position>car.max+1.25)car.position=-1.19
    if(car.position< -1.25)car.position=car.max+1.19
  }
}
