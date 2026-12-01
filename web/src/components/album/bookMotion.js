const clamp = n => Math.max(0, Math.min(1, n))
export const panels = 12

// Track horizontal travel of the free edge. Its projection is the cosine of the hinge angle.
export function paintCover(volume, openness) {
  const angle = Math.acos(1 - 2 * clamp(openness))
  volume.style.setProperty('--cover-angle', -angle + 'rad')
  volume.style.setProperty('--closed', String(1 - openness))
}

export function paintLeaf(layer, phase, width, grasp) {
  if (!layer) return
  const angle = Math.acos(1 - 2 * clamp(phase))
  const lift = Math.sin(angle)
  const segment = width / panels
  let x = 0, z = 0
  for (let i = 0; i < panels; i++) {
    const u = (i + .5) / panels
    const tangent = angle + lift * (u - .5) * 1.1
    const panel = layer.children[i]
    const droop = lift * u * u * grasp * width * .034
    panel.style.transform = 'translate3d('+x+'px,'+droop+'px,'+z+'px) rotateY('+(-tangent)+'rad)'
    panel.style.setProperty('--shade', (.21 * Math.abs(Math.sin(tangent)) * (.55 + u*.45)).toFixed(3))
    x += segment * Math.cos(tangent)
    z += segment * Math.sin(tangent)
  }
}

export function dragProgress(dx, direction, travel) {
  return clamp(-dx * direction / travel)
}
