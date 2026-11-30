const duration = { praca: 3.6, mercado: 3.2, petshop: 3.8 }
const resting = { cachorro: 'sentar', gato: 'sentar', coelho: 'sentar', capivara: 'deitar', dragao: 'deitar', passaro: 'parado' }

// Observe a pose que foi desenhada. O primeiro retrato de cada passeio/pet
// estabelece a linha de base, inclusive ao remontar durante uma visita.
export function createCityStopFoley(foley) {
  let previousPet, previousVisit, previousAction
  return (run, pet, action, visible=true) => {
    const matches=pet && run && (run.pet_id==null || Number(run.pet_id)===Number(pet.id))
    const owner=matches ? [run.id,pet.id,pet.species].join('/') : null
    const at=run?.progress?.at
    const visit=owner && !run.progress?.leg && Object.hasOwn(duration,at)
      ? [owner,at,run.progress.at_since].join('/') : null
    const sound=visit && (action==='deitar' ? 'deitar' : at==='praca' && action==='cheirar' ? 'forragear' : null)
    foley.setTarget(visible ? visit : null)
    if (visible && owner===previousPet && sound && (visit!==previousVisit || sound!==previousAction) &&
        (sound!=='deitar' || visit===previousVisit)) foley.play(pet.species,sound)
    previousPet=owner
    previousVisit=visit
    previousAction=sound
  }
}

// The server owns the arrival time. Legacy snapshots share one local clock
// per visit, so refreshes and pet/appearance updates don't replay an arrival.
export function createCityPetStop() {
  let runId, place, stamp, start
  return function sample(run, now, species, reduced = false) {
    const progress = run?.progress
    const at = progress?.at
    const serverNow = now + (run?.serverOffsetMs || 0)
    if (progress?.leg || !Object.hasOwn(duration, at)) {
      place = null
      return { action: 'parado', yaw: 0, pitch: 0, tilt: 0 }
    }
    if (place !== at || runId !== run.id || stamp !== progress.at_since) {
      const timestamp = Date.parse(progress.at_since)
      const oldStart = place === at && runId === run.id ? start : serverNow
      start = Number.isFinite(timestamp) ? timestamp : oldStart
      runId = run.id
      place = at
      stamp = progress.at_since
    }
    const age = Math.max(0, (serverNow - start) / 1000)
    const t = Math.min(1, age / duration[at])
    if (t === 1) return { action: resting[species] || 'parado', yaw: 0, pitch: 0, tilt: 0 }
    // Begin and end at the shared destination heading. The lateral look and
    // head cock are additive only during the visit, never part of locomotion.
    const envelope = Math.sin(Math.PI * t)
    const scan = reduced ? 0 : envelope * Math.sin(t * Math.PI * 2)
    const bird = species === 'passaro'
    if (at === 'praca') {
      return { action: bird ? 'parado' : 'cheirar', yaw: .39 * scan, pitch: 0, tilt: bird ? .15 * scan : 0 }
    }
    if (at === 'mercado') {
      const scent = !bird && t > .48
      return { action: scent ? 'cheirar' : 'parado', yaw: -.22 * scan,
        pitch: scent ? 0 : -.19 * Math.sin(Math.PI * Math.min(1,t/.48)), tilt: 0 }
    }
    return { action: 'parado', yaw: .24 * scan, pitch: -.21 * envelope, tilt: (reduced ? .08 : .25) * envelope }
  }
}
