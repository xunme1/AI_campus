export type Rect = { x: number; y: number; width: number; height: number }

export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Closest clear label position in the projected screen plane. A nearest free rectangle either
 *  keeps its preferred coordinate or touches an edge of a face, another label, or the viewport. */
export function placeName(pref: Rect, blocked: Rect[], view?: Rect): Rect {
  const cost = ({ x, y }: Rect) => (x - pref.x) ** 2 + (y - pref.y) ** 2
  const fits = ({ x, y, width, height }: Rect) => !view || (
    x >= view.x && x + width <= view.x + view.width &&
    y >= view.y && y + height <= view.y + view.height
  )
  const clear = (box: Rect) => !blocked.some(obstacle => overlaps(box, obstacle))
  if (fits(pref) && clear(pref)) return pref
  const xs = [pref.x], ys = [pref.y]
  if (view) {
    xs.push(view.x, view.x + view.width - pref.width)
    ys.push(view.y, view.y + view.height - pref.height)
  }
  for (const box of blocked) {
    xs.push(box.x - pref.width - 0.01, box.x + box.width + 0.01)
    ys.push(box.y - pref.height - 0.01, box.y + box.height + 0.01)
  }
  let best = pref, nearest = Infinity, inView = false
  for (const x of xs) for (const y of ys) {
    const box = { ...pref, x, y }
    const within = fits(box), distance = cost(box)
    if ((inView && !within) || (within === inView && distance >= nearest)) continue
    if (!clear(box)) continue
    best = box
    inView = within
    nearest = distance
  }
  return best
}

type Point = [number, number]

/** Search sideways in camera space first. A room can clamp a candidate to its walls, or
 *  reject it (for instance when an outdoor passerby would be moved into a building). */
export function separateFeet(
  x: number, y: number, yaw: number, taken: Point[],
  constrain: (px: number, py: number) => Point | undefined
): Point {
  const clearance = (px: number, py: number) =>
    Math.min(...taken.map(([tx, ty]) => Math.hypot(tx - px, ty - py)))
  let best: Point = [x, y], gap = clearance(x, y)
  if (gap >= 26) return best
  for (let ring = 1; ring <= taken.length + 1; ring++) {
    const radius = ring * 42
    for (const octant of [0, 4, 1, 3, 7, 5, 2, 6]) {
      const angle = octant * Math.PI / 4 - yaw
      const at = constrain(x + radius * Math.cos(angle), y + radius * Math.sin(angle))
      if (!at) continue
      const distance = clearance(...at)
      if (distance >= 26) return at
      if (distance > gap) {
        best = at
        gap = distance
      }
    }
  }
  return best
}
