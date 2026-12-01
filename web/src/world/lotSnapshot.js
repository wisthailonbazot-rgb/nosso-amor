// Each pet has at most one active routine. Keep its last outcome so delayed
// panel or socket events cannot send the resident back to a finished activity.
export function createLotRoutines() {
  const latest = new Map()
  let version = 0
  const active = () => [...latest.values()].map(entry => entry.run).filter(run => run.status === 'active')

  function accept(run) {
    const entry = latest.get(run.pet_id)
    if (entry) {
      const previous = entry.run
      if (run.id === previous.id) {
        if (previous.status !== 'active' || run.status === previous.status) return false
      } else if (run.started_at < previous.started_at) return false
    }
    latest.set(run.pet_id, {run, version: ++version})
    return true
  }

  return {
    get version() { return version },
    event(run) {
      return run?.id && accept(run) ? active() : null
    },
    snapshot(runs, requestedAt) {
      const incoming = new Map(runs.map(run => [run.pet_id, run]))
      for (const [petId, entry] of latest) {
        if (entry.version > requestedAt) {
          const candidate = incoming.get(petId)
          if (!candidate || candidate.started_at <= entry.run.started_at) incoming.delete(petId)
        } else if (entry.run.status === 'active' && !incoming.has(petId)) {
          accept({...entry.run, status:'absent'})
        }
      }
      for (const run of incoming.values()) accept(run)
      return active()
    },
  }
}

// API responses are plain JSON. A pet-only refresh can reuse the geometry,
// while any change to furniture, switches, partitions or mess invalidates it.
export function reuseLotData(previous, incoming) {
  return previous !== undefined && JSON.stringify(previous) === JSON.stringify(incoming) ? previous : incoming
}

export function applyResidentEvent(house, pet) {
  if (!house?.pets?.some(resident => resident.id === pet.id)) return house
  const selected = house.pets.some(resident => resident.active && resident.id === pet.id)
  return {...house, pet:selected ? {...house.pet,...pet} : house.pet,
    pets:house.pets.map(resident => resident.id === pet.id ? {...resident,...pet} : resident)}
}
