// Fully open folding timber screen. Narrow, fabric-backed slats stack
// sideways at the jamb. The last three folds and the flush pull stay visible.
// No neighboring wall pocket or furniture-free swing area is required.
export function retractedDoor(box, start, bottom, height, wood) {
  box('carvalho', start + .022, 0, bottom, .044, height, .032, wood)
  for (let i = 0; i < 3; i++) {
    box('carvalho', start + .050 + i * .011, 0, bottom, .010, height, .026, wood)
  }
  if (height > .7) {
    for (const side of [-1, 1]) {
      box('metal', start + .072, side * .0145, bottom + height * .47,
        .008, .083, .003, '#655848')
    }
  }
}
