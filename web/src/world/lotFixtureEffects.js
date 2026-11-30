import { PointLight } from 'three'
import { LIGHT_PERIODS } from './lotLighting.js'
import { fixtureSwitch, createHaloResources, mountFixture } from './lotFixtureParts.js'

/**
 * Apply room switches to the actual furniture instances tagged by lotWorld.place().
 * setState may precede async GLB loading. update takes scene time in seconds;
 * activeCode prioritizes local light slots, while every enabled fixture can animate.
 */
export function createFixtureEffects(scene) {
  const entries = new Map(), pending = new Set(), lights = []
  let halo, dead = false, nextScan = 0
  const getHalo = () => halo ??= createHaloResources()

  function detach(entry) {
    if (!entry.effect) return
    entry.root.removeEventListener('removed', entry.onRemove)
    entry.effect.dispose()
    entry.effect = entry.root = null
    pending.add(entry)
    nextScan = 0
    for (const slot of lights) {
      if (slot.entry === entry) { slot.entry = null; slot.point.visible = false }
    }
  }

  function discover() {
    // GLBs may arrive between state updates. Once all are bound, only the
    // furniture's own removal event can schedule another discovery.
    const found = []
    scene.traverse(root => {
      const hit = root.userData.lotHit
      if (hit?.kind !== 'item' || !fixtureSwitch.has(root.name)) return
      const entry = entries.get(hit.room.code + ':' + hit.item.id)
      if (entry && !entry.effect && entry.shape === root.name) found.push([entry, root])
    })
    for (const [entry, root] of found) {
      if (entry.effect) continue
      const effect = mountFixture(root, entry.shape, getHalo)
      if (!effect) continue
      entry.root = root
      entry.effect = effect
      entry.onRemove = () => detach(entry)
      root.addEventListener('removed', entry.onRemove)
      effect.set(entry.on)
      pending.delete(entry)
    }
  }

  function setState(rooms, settings = {}) {
    if (dead) return
    const keep = new Set()
    for (const room of rooms) for (const item of room.items || []) {
      const control = fixtureSwitch.get(item.shape)
      if (!control) continue
      const key = room.code + ':' + item.id
      keep.add(key)
      let entry = entries.get(key)
      if (entry?.shape !== item.shape) {
        if (entry) { detach(entry); pending.delete(entry) }
        entry = { shape: item.shape, room: room.code, on: false }
        entries.set(key, entry)
        pending.add(entry)
      }
      const on = settings?.[room.code]?.[control] === true
      if (entry.on !== on) { entry.on = on; entry.effect?.set(on) }
    }
    for (const [key, entry] of entries) if (!keep.has(key)) {
      detach(entry)
      pending.delete(entry)
      entries.delete(key)
    }
    if (pending.size) discover()
  }

  function update(time, reduced, activeCode) {
    if (dead) return
    if (pending.size && (time >= nextScan || nextScan - time > .5)) {
      discover()
      nextScan = time + .5
    }
    const night = scene.background?.isColor && scene.background.getHex() === LIGHT_PERIODS.noite.haze
    let first, second, firstRank = -1, secondRank = -1
    for (const entry of entries.values()) {
      if (!entry.on || !entry.effect) continue
      entry.effect.frame(time, reduced, night)
      if (!entry.effect.anchor) continue
      const rank = (entry.room === activeCode ? 2 : 0) + (entry.shape === 'lamp' ? 1 : 0)
      if (rank > firstRank) {
        second = first; secondRank = firstRank
        first = entry; firstRank = rank
      } else if (rank > secondRank) {
        second = entry; secondRank = rank
      }
    }
    for (let i = 0; i < 2; i++) {
      const entry = i ? second : first
      let slot = lights[i]
      if (!slot && entry) {
        const point = new PointLight()
        point.name = 'fixture-local-light'
        scene.add(point)
        slot = lights[i] = { point }
      }
      if (!slot) continue
      const { point } = slot
      slot.entry = entry
      point.visible = Boolean(entry)
      if (!entry) continue
      const candle = entry.shape === 'candles'
      point.color.setHex(candle ? 0xffad59 : 0xffd499)
      point.distance = candle ? 1.8 : 3.8
      point.intensity = (candle ? .48 : 3.1) * (night ? 1 : .32)
      entry.effect.anchor.getWorldPosition(point.position)
      scene.worldToLocal(point.position)
    }
  }

  function dispose() {
    if (dead) return
    dead = true
    for (const entry of entries.values()) detach(entry)
    entries.clear()
    pending.clear()
    for (const { point } of lights) { point.removeFromParent(); point.dispose() }
    halo?.texture.dispose()
    halo?.geometry.dispose()
  }

  return { setState, update, dispose }
}
