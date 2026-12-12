import type { CampusLocale, CampusRoutes, Point } from '../campusRoutes'
import { campusEvents } from '../events/catalog/campus'
import type { EventDefinition } from '../events/types'
import { hobbyByDorm } from './hobbies'
import type { StudentFrame } from './protocol'

type Action = Pick<EventDefinition, 'id' | 'scope' | 'visual'>
type Prop = CampusLocale['props'][number]
type PlacedProp = Prop & { position: Point }
type Place = { id: string; position: Point }
type Reservation<T> = { student: T; options: Place[]; held?: Place }

// Virtual furniture shares unfolded coordinates with the renderer. It never becomes
// a topology node or changes map signatures used by saved routes and old recordings.
export const HOBBY_USE: Point = [-58, 78]
export function hobbyStation(dormId: string, bounds?: CampusLocale['bounds']) {
  if (!bounds || bounds.width < 400 || bounds.height < 220 || !Object.hasOwn(hobbyByDorm, dormId)) return
  const id = dormId + '__hobby'
  // The first room's north-facing bed extends further east than the other beds.
  const x = bounds.x + (dormId === 'home_01' ? 262 : 228)
  const y = bounds.y + 50
  const [dx, dy] = HOBBY_USE
  const position: Point = [x, y]
  const places: Place[] = [
    { id, position: [x + dx, y + dy] },
    { id: id + '_guest', position: [x - dx, y + dy] },
  ]
  return { id, hobby: hobbyByDorm[dormId], position, places }
}

function hasPosition(prop: Prop): prop is PlacedProp {
  return !!prop.position && prop.position.every(Number.isFinite)
}

// Some older chair instances have a generated definition but an explicit seat use point.
const seatingProp = (prop: Prop) =>
  /^core:(seat|reading_desk|dining_table|bed)@/.test(prop.definition) || prop.id.endsWith('__seat')

/** Free time in a public seating area uses the same desks or benches as its scheduled activity. */
export function roomActivity(locale: string) {
  const defaults = ['eat_at_canteen', 'attend_class', 'study_in_library', 'drink_at_cafe']
  return campusEvents.find(event => defaults.includes(event.id) &&
    event.scope.kind === 'locales' && event.scope.locales.includes(locale))
}

function matchingSeats(locale: CampusLocale, dorm: string, action?: Action): Place[] {
  if (action?.id === 'practice_hobby' || action?.id === 'hobby_together') {
    const station = hobbyStation(locale.id, locale.bounds)
    if (station) return locale.id === dorm ? station.places : station.places.reverse()
  }
  const event = !action || action.id === 'idle' ? roomActivity(locale.id) : action
  const props = locale.props.filter(hasPosition).filter(seatingProp)
  if (!event && locale.id.startsWith('home_')) {
    return props.filter(prop => prop.definition.startsWith('core:reading_desk@'))
  }
  if (!event) return []
  const anchor = event.visual.propAnchor
  const matches = (prop: Prop, key: string) => prop.id === key || prop.id.startsWith(key + '_') ||
    prop.id.endsWith('__' + key) || prop.definition.startsWith('core:' + key + '@')
  const keys = [...(anchor ? [anchor] : []), ...(event.scope.kind === 'locales' ? event.scope.props ?? [] : [])]
  return props.filter(prop => keys.some(key => matches(prop, key))).sort((a, b) =>
    Number(!!anchor && matches(b, anchor)) - Number(!!anchor && matches(a, anchor)) ||
    a.id.localeCompare(b.id, 'en', { numeric: true }))
}

/** Keep existing claims, then offer appointment partners the closest pair of vacancies. */
function reservePlaces<T extends StudentFrame>(residents: Reservation<T>[]) {
  const claimed = new Set<string>()
  const partners = new Map<string, Reservation<T>[]>()
  for (const resident of residents) {
    const id = resident.student.appointmentId
    if (id) {
      const group = partners.get(id) ?? []
      group.push(resident)
      partners.set(id, group)
    }
    if (resident.held && !claimed.has(resident.held.id)) claimed.add(resident.held.id)
    else resident.held = undefined
  }

  for (const group of partners.values()) {
    if (group.length !== 2) continue
    const [a, b] = group
    const available = (p: Place) => !claimed.has(p.id) || p.id === a.held?.id || p.id === b.held?.id
    const rights = b.options.filter(available)
    let closest: [Place, Place] | undefined
    let distance = Infinity
    let retained = -1
    for (const left of a.options.filter(available)) {
      for (const right of rights) {
        if (left.id === right.id) continue
        const separation = Math.hypot(left.position[0] - right.position[0], left.position[1] - right.position[1])
        const same = Number(left.id === a.held?.id) + Number(right.id === b.held?.id)
        if (separation < distance || (separation === distance && same > retained)) {
          closest = [left, right]
          distance = separation
          retained = same
        }
      }
    }
    if (closest) {
      if (a.held) claimed.delete(a.held.id)
      if (b.held) claimed.delete(b.held.id)
      a.held = closest[0]
      b.held = closest[1]
      claimed.add(a.held.id)
      claimed.add(b.held.id)
    }
  }

  for (const r of residents) {
    if (!r.held) r.held = r.options.find(p => !claimed.has(p.id))
    if (r.held) {
      claimed.add(r.held.id)
      r.student.position = [...r.held.position]
    }
  }
}

/** The arrival aisle is authored as open floor. Search outwards on a character-sized grid,
 * inside the room walls and clear of furniture. Outside, use the promenade by the arrival. */
function standingSpots(locale: CampusLocale, arrival: Point, count: number): Point[] {
  const [x, y] = arrival
  const bounds = locale.bounds && locale.bounds.width > 0 && locale.bounds.height > 0 ? locale.bounds : undefined
  const mx = bounds ? Math.min(24, bounds.width / 4) : 0
  const my = bounds ? Math.min(24, bounds.height / 4) : 0
  const left = bounds ? bounds.x + mx : x - 96
  const right = bounds ? bounds.x + bounds.width - mx : x + 96
  const top = bounds ? bounds.y + my : y
  const bottom = bounds ? bounds.y + bounds.height - my : y + 96
  const props: Place[] = locale.props.filter(hasPosition)
  const station = hobbyStation(locale.id, bounds)
  if (station) props.push(station, ...station.places)
  const candidates: { point: Point; clearance: number; distance: number }[] = []
  // Even a small imported room has space for count distinct samples along its longest axis.
  const finePitch = Math.max(right - left, bottom - top) / (count + props.length + 1)
  for (const pitch of [48, Math.min(48, finePitch)]) {
    candidates.length = 0
    // Keep the arrival point free for walkers so one arrival never displaces a standing peer.
    const originX = Math.max(left, Math.min(right, x + pitch / 2))
    const originY = Math.max(top, Math.min(bottom, y))
    for (let row = Math.ceil((top - originY) / pitch); row <= Math.floor((bottom - originY) / pitch); row++) {
      for (let col = Math.ceil((left - originX) / pitch); col <= Math.floor((right - originX) / pitch); col++) {
        const point: Point = [originX + col * pitch, originY + row * pitch]
        const clearance = Math.min(76, ...props.map(p => Math.hypot(p.position[0] - point[0], p.position[1] - point[1])))
        if (clearance > 0) candidates.push({ point, clearance, distance: Math.hypot(point[0] - x, point[1] - y) })
      }
    }
    if (candidates.length >= count) break
  }
  candidates.sort((a, b) => b.clearance - a.clearance || a.distance - b.distance)
  const cutoff = candidates[count - 1].clearance
  return candidates.filter(candidate => candidate.clearance >= cutoff).map(candidate => candidate.point)
}

/** Rebuild each locale's reservations from the committed roster. Walks and invalidated
 * claims drop out before vacancies are assigned. The roster is also the source of truth
 * when a staged day is committed from a structured clone. */
export function settleStudents<T extends StudentFrame>(graph: CampusRoutes, students: readonly T[],
    actionOf: (student: T) => Action | undefined = () => undefined) {
  const rooms = new Map<CampusLocale, Reservation<T>[]>()
  for (const student of students) {
    if (student.destination || student.chatPartnerId) {
      delete student.seatPropId
      continue
    }
    const locale = graph.locales.get(student.locale)!
    const residents = rooms.get(locale) ?? []
    const options = matchingSeats(locale, student.dorm, actionOf(student))
    residents.push({ student, options, held: options.find(p => p.id === student.seatPropId) })
    rooms.set(locale, residents)
  }

  for (const [locale, residents] of rooms) {
    residents.sort((a, b) => a.student.id.localeCompare(b.student.id))
    reservePlaces(residents)
    const standing: T[] = []
    for (const { student, held } of residents) {
      if (held) student.seatPropId = held.id
      else {
        delete student.seatPropId
        standing.push(student)
      }
    }
    if (!standing.length) continue
    const arrival = graph.nodes.get(locale.arrival_node)!
    const spots = standingSpots(locale, [arrival.x, arrival.y], standing.length)
      .map((position, i) => ({ id: String(i), position }))
    reservePlaces(standing.map(student => ({ student, options: spots,
      held: spots.find(({ position: [x, y] }) => x === student.position[0] && y === student.position[1]) })))
  }
}
