import { createWorkshop } from './kitchenArtGeometry.js'
import { createRoom } from './kitchenArtRoom.js'
import { createStation } from './kitchenArtStations.js'
import { createChef } from './kitchenArtChef.js'
import { createFood } from './kitchenArtFood.js'

/**
 * One resource owner per kitchen. Models face +Z; +X is col, +Z is row.
 * All returned nodes can be independently moved, hidden, attached or removed.
 * room.userData.setView(camera.position) updates the two exterior cutaways.
 * station.userData.{foodHeight,labelHeight} are local heights in cell units.
 * On pia/pratos call station.userData.setPlates(0..3) when counts change.
 * chef.userData.hand accepts food; animate(phaseRadians, walking, working,
 * reduced, timeSeconds) poses the rig without moving the chef root.
 * Detach old food on replacement; dispose the factory after removing its scene.
 */
export function createKitchenArt() {
  const { model, dispose } = createWorkshop()
  const food = createFood(model)
  return {
    room: (width, height) => createRoom(model, width, height),
    station: e => createStation(model, food, e),
    chef: side => createChef(model, side),
    food,
    dispose,
  }
}
