import {cellKey} from '../render/housePlan.js'
import {advanceResident,createResident} from './lotResidents.js'

// A pet owns its cell until its paws reach the centre of the next cell.
// While crossing the edge, both cells are reserved. This lets a rabbit wait
// at a doorway without passing through a larger resident travelling out.
function footprint(walk) {
  const current=cellKey(...walk.cell)
  const between=Math.abs(walk.x-walk.cell[0]-.5)+Math.abs(walk.z-walk.cell[1]-.5)>.0001
  return between && walk.route.length ? [current,cellKey(...walk.route[0])] : [current]
}

export function createResidentTraffic() {
  const walkers=new Map(),reserved=new Set()
  function update(plan,pets,{now,dt,editing=false,routines=[],onStep,onFoley,audibleRoom,onAudibleTarget,inFrame}) {
    const selected=pets.find(p=>p.active) || (pets.length===1 ? pets[0] : null)
    function audible(pet,walk) {
      return !editing && (audibleRoom===undefined || (pet===selected && audibleRoom!=null &&
        plan.cells.get(cellKey(Math.floor(walk.x),Math.floor(walk.z)))===audibleRoom && (!inFrame || inFrame(walk))))
    }
    if(!selected || editing || !audibleRoom) onAudibleTarget?.(null)
    const live=new Set(pets.filter(p=>p.species).map(p=>p.id))
    for(const id of walkers.keys())if(!live.has(id))walkers.delete(id)
    reserved.clear()
    for(const walk of walkers.values())for(const key of footprint(walk))reserved.add(key)
    for(const pet of pets){
      if(!pet.species)continue
      const routine=routines.find(run=>run.status==='active' && Number(run.pet_id)===Number(pet.id)) || null
      let walk=walkers.get(pet.id)
      if(walk)for(const key of footprint(walk))reserved.delete(key)
      else{
        walk=createResident(plan,pet,now,reserved)
        if(!walk){if(pet===selected)onAudibleTarget?.(null);continue}
        // Reabrir a cena pode reconstruir o caminho visual de uma rotina antiga.
        walk.restoredRoutine=routine && (routine.id ?? routine.started_at)
        walkers.set(pet.id,walk)
      }
      const updateTarget=()=>{
        if(pet===selected) onAudibleTarget?.(audible(pet,walk) ? audibleRoom+'/'+pet.id+'/'+pet.species : null)
      }
      updateTarget()
      if(!advanceResident(plan,pet,walk,{now,dt,editing,routine,
        onStep:species=>{if(audible(pet,walk))onStep?.(species)},
        onFoley:(species,action)=>{
          if(audible(pet,walk) && (!routine || (routine.id ?? routine.started_at)!==walk.restoredRoutine)) onFoley?.(species,action)
        },
        avoid:reserved,neighbors:walkers})){
        if(pet===selected)onAudibleTarget?.(null)
        walkers.delete(pet.id)
        continue
      }
      for(const key of footprint(walk))reserved.add(key)
      updateTarget()
    }
    return walkers
  }
  return {update}
}
