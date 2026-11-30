import { group, paint as p } from './kitchenArtGeometry.js'

function uniform(add, second) {
  const apron = second ? '#ae594c' : '#497a83'
  const binding = second ? '#edb16f' : '#9fc5ba'
  const hair = second ? '#593f36' : '#473a35'
  const skin = second ? '#ce916f' : '#e9b48d'
  // Coordinates here are relative to the hip pivot.
  add('oval', p.white, 0, .215, 0, .446, .53, .322)
  add('pot', apron, 0, .075, 0, .434, .219, .327)
  add('box', apron, 0, .222, .14, .266, .264, .055)
  for (const x of [-.104, .104]) add('box', binding, x, .354, .112, .039, .12, .033, -.41)
  add('box', binding, 0, .108, .165, .298, .031, .028)
  add('box', binding, 0, .174, .177, .128, .065, .016, 0, 0, second ? -.12 : 0)
  add('oval', skin, 0, .554, .006, .404, .397, .36)
  add('oval', hair, 0, .617, -.042, .409, .298, .321)
  for (const x of [-.197, .197]) add('oval', skin, x, .533, .003, .077, .101, .068)
  for (const x of [-.078, .078]) {
    add('oval', p.ink, x, .565, .17, .034, .043, .028)
    add('oval', hair, x, .607, .153, .064, .017, .024, 0, 0, x * 1.4)
  }
  add('oval', skin, 0, .526, .183, .075, .067, .061)
  add('oval', hair, .005, .476, .16, .051, .012, .016)
  add('drum', p.cream, 0, .721, -.004, .377, .13, .338)
  const lobes = second ? 4 : 5
  for (let i = 0; i < lobes; i++) {
    const a = i * 2 * Math.PI / lobes
    add('oval', p.white, Math.sin(a) * .098, .809, Math.cos(a) * .084,
      .254, second ? .174 : .224, .245)
  }
  add('oval', p.white, 0, .836, 0, .277, second ? .193 : .244, .24)
}

export function createChef(model, side) {
  const root = group('chef-' + side)
  const second = side === 'p2'
  const body = group('bacia', 0, .365, 0)
  root.add(body)
  const torso = group('tronco')
  torso.add(model(second ? 'avental-terracota' : 'avental-azul', add => uniform(add, second)))
  body.add(torso)
  const arms = [], legs = []
  for (const sign of [-1, 1]) {
    const leg = group('quadril', sign * .111, 0, 0)
    leg.add(model('perna', add => {
      add('pot', p.ink, 0, -.139, 0, .16, .295, .165)
      add('oval', '#4c413a', 0, -.294, .029, .178, .142, .239)
    }))
    body.add(leg)
    legs.push(leg)
    const arm = group('ombro', sign * .198, .303, 0)
    arm.add(model(second ? 'manga-terracota' : 'manga-azul', add => {
      add('oval', p.white, 0, -.061, .006, .147, .209, .151)
      add('drum', p.linen, 0, -.13, .032, .131, .043, .132, -.21)
      add('oval', second ? '#ce916f' : '#e9b48d', 0, -.155, .094, .119, .128, .224, .29)
    }))
    torso.add(arm)
    arms.push(arm)
  }
  const hand = group('mão', -.012, -.124, .252)
  arms[1].add(hand)
  root.userData.hand = hand
  root.userData.animate = (walkPhase = 0, walking = false, working = false, reduced = false, timeSeconds = 0) => {
    const stride = walking && !reduced ? Math.sin(walkPhase) : 0
    const chop = working && !reduced ? Math.sin(timeSeconds * 11) : 0
    body.position.y = .365 + .025 * Math.abs(stride)
    torso.rotation.x = working ? .14 + chop * .033 : 0
    legs[0].rotation.x = stride * .59
    legs[1].rotation.x = -stride * .59
    arms[0].rotation.x = working ? -.52 + chop * .18 : -stride * .41
    arms[1].rotation.x = working ? -.58 - chop * .4 : stride * (hand.children.length ? .12 : .41)
    hand.rotation.x = -arms[1].rotation.x - torso.rotation.x
  }
  return root
}
