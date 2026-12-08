import type { CampusLocale, CampusRoutes, Point } from '../campusRoutes'
import { campusEvents } from '../events/catalog/campus'
import type { EventDefinition } from '../events/types'
import type { StudentFrame } from './protocol'

type Action = Pick<EventDefinition, 'id' | 'scope' | 'visual'>
type Prop = CampusLocale['props'][number]
type PlacedProp = Prop & { position: Point }

function hasPosition(prop: Prop): prop is PlacedProp {
  return !!prop.position && prop.position.every(Number.isFinite)
}

const seatedActions = new Set(['eat_at_canteen', 'attend_class', 'study_in_library', 'drink_at_cafe', 'sleep_in_dorm'])

/** Free time in a public seating area uses the same desks or benches as its scheduled activity. */
export function roomActivity(locale: string) {
  return campusEvents.find(event => seatedActions.has(event.id) &&
    event.scope.kind === 'locales' && event.scope.locales.includes(locale))
}

function matchingSeats(locale: CampusLocale, action?: Action) {
  const event = !action || action.id === 'idle' ? roomActivity(locale.id) : action
  const props = locale.props.filter(hasPosition)
  if (!event && locale.id.startsWith('home_')) {
    return props.filter(prop => prop.definition.startsWith('core:reading_desk@'))
  }
  if (!event || !seatedActions.has(event.id)) return []
  const anchor = event.visual.propAnchor
  const matches = (prop: Prop, key: string) => prop.id === key || prop.id.startsWith(key + '_') ||
    prop.id.endsWith('__' + key) || prop.definition.startsWith('core:' + key + '@')
  const keys = [...(anchor ? [anchor] : []), ...(event.scope.kind === 'locales' ? event.scope.props ?? [] : [])]
  return props.filter(prop => keys.some(key => matches(prop, key))).sort((a, b) =>
    Number(!!anchor && matches(b, anchor)) - Number(!!anchor && matches(a, anchor)) ||
    a.id.localeCompare(b.id, 'en', { numeric: true }))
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
  const props = locale.props.filter(hasPosition)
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
  const rooms = new Map<CampusLocale, { student: T; seats: PlacedProp[] }[]>()
  for (const student of students) {
    if (student.destination) {
      delete student.seatPropId
      continue
    }
    const locale = graph.locales.get(student.locale)!
    const residents = rooms.get(locale) ?? []
    residents.push({ student, seats: matchingSeats(locale, actionOf(student)) })
    rooms.set(locale, residents)
  }

  for (const [locale, residents] of rooms) {
    residents.sort((a, b) => a.student.id.localeCompare(b.student.id))
    const claimed = new Set<string>()
    for (const { student, seats } of residents) {
      const held = seats.find(seat => seat.id === student.seatPropId)
      if (held && !claimed.has(held.id)) {
        claimed.add(held.id)
        student.position = [...held.position]
      } else {
        delete student.seatPropId
      }
    }
    const standing: T[] = []
    for (const { student, seats } of residents) {
      if (student.seatPropId) continue
      const seat = seats.find(prop => !claimed.has(prop.id))
      if (seat) {
        claimed.add(seat.id)
        student.seatPropId = seat.id
        student.position = [...seat.position]
      } else {
        standing.push(student)
      }
    }
    if (!standing.length) continue
    const arrival = graph.nodes.get(locale.arrival_node)!
    const spots = standingSpots(locale, [arrival.x, arrival.y], standing.length)
    const unplaced = standing.filter(student => {
      const previous = spots.findIndex(([x, y]) => x === student.position[0] && y === student.position[1])
      if (previous < 0) return true
      spots.splice(previous, 1)
      return false
    })
    for (const [i, student] of unplaced.entries()) student.position = spots[i]
  }
}
