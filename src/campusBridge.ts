import type { CampusWeather, CampusWorldFrame, StudentFrame } from './shared/protocol'
import type { ClientToServerMsg, StudentKernelSnapshot, WorldMeta } from './shared/simContracts'
import { CampusRoutes, type CampusTopology } from './campusRoutes'
import { roomActivity, settleStudents } from './shared/studentPlaces'
import { campusProfiles, campusStudents } from './shared/students'

export { campusStudents } from './shared/students'
export type { CampusWorldFrame, StudentFrame } from './shared/protocol'

export type CampusCommand =
  | { type: 'time'; minutes: number }
  | { type: 'weather'; weather: CampusWeather }
  | { type: 'move'; student: string; destination: string }
  | { type: 'speak'; student: string }

/** Implement these methods on a WebSocket adapter to use a remote discrete-tick simulation.
 * Subscribe delivers the current snapshot when available, followed by ordered snapshots.
 * Dispatch sends a serializable command. Dispose releases the transport and its listeners.
 */
export interface CampusBridge {
  subscribe(listener: (frame: CampusWorldFrame) => void): () => void
  subscribeMeta?(listener: (meta: WorldMeta, students: readonly StudentKernelSnapshot[]) => void): () => void
  dispatchKernel?(command: ClientToServerMsg): void
  dispatch(command: CampusCommand): void
  dispose(): void
}

const MS_PER_WALKING_MINUTE = 800
const FRAME_INTERVAL_MS = 100

interface Journey {
  legs: NonNullable<ReturnType<CampusRoutes['plan']>>
  destination: string
  started: number
}

export class LocalCampusBridge implements CampusBridge {
  private graph: CampusRoutes
  private students: StudentFrame[]
  private journeys = new Map<string, Journey>()
  private listeners = new Set<(frame: CampusWorldFrame) => void>()
  private minutes = 570
  private weather: CampusWeather = 'clear'
  private tick = 0
  private animation = 0
  private lastUpdate = 0

  constructor(topology: CampusTopology) {
    this.graph = new CampusRoutes(topology)
    this.students = campusStudents(this.graph)
    settleStudents(this.graph, this.students)
  }

  subscribe(listener: (frame: CampusWorldFrame) => void) {
    this.listeners.add(listener)
    listener(this.frame())
    return () => this.listeners.delete(listener)
  }

  private frame(): CampusWorldFrame {
    return { tick: this.tick, students: this.students, minutes: this.minutes, weather: this.weather }
  }

  private publish() {
    this.tick++
    const frame = this.frame()
    for (const listener of this.listeners) listener(frame)
  }

  dispatch(command: CampusCommand) {
    if (command.type === 'time') {
      if (!Number.isFinite(command.minutes)) return
      this.minutes = Math.max(0, Math.min(1440, Math.round(command.minutes)))
    } else if (command.type === 'weather') this.weather = command.weather
    else {
      const index = this.students.findIndex(student => student.id === command.student)
      if (index < 0) return
      const student = this.students[index]
      if (command.type === 'speak') {
        const thought = { sequence: this.tick + 1, text: campusProfiles[index].line }
        this.students = this.students.map(member => member.id === student.id ? { ...member, thought } : member)
      } else {
        const destination = this.graph.locales.get(command.destination)
        if (!destination) return
        const now = performance.now()
        // Sample before replanning so a redirect between ticks starts at the actual walking position.
        this.advance(now)
        const current = this.students[index]
        const active = this.journeys.get(current.id)
        if (!active && current.locale === destination.id) {
          this.publish()
          return
        }
        const from = active && this.graph.sample(active.legs, (now - active.started) / MS_PER_WALKING_MINUTE)
        const start = from ?? this.graph.locales.get(current.locale)!.arrival_node
        const legs = this.graph.plan(start, destination.arrival_node)
        if (!legs) throw new Error('找不到通往' + destination.name + '的步行路线')
        this.journeys.set(current.id, { legs, destination: destination.id, started: now })
        const moving = { ...current, seatPropId: undefined, destination: destination.id, status: '步行中',
          verb: '前往', route: legs.map(leg => leg.edge.id) }
        this.students = this.students.map(member => member.id === current.id ? moving : member)
        this.settleStudents()
        this.advance(now)
        if (this.journeys.size && !this.animation) this.animation = requestAnimationFrame(this.animate)
      }
    }
    this.publish()
  }

  private advance(now: number) {
    if (!this.journeys.size) return
    let arrived = false
    this.students = this.students.map(student => {
      const trip = this.journeys.get(student.id)
      if (!trip) return student
      const sample = this.graph.sample(trip.legs, (now - trip.started) / MS_PER_WALKING_MINUTE)
      if (sample) return { ...student, locale: sample.locale, position: sample.position }
      this.journeys.delete(student.id)
      arrived = true
      const arrival = this.graph.nodes.get(this.graph.locales.get(trip.destination)!.arrival_node)!
      return { ...student, locale: trip.destination, position: [arrival.x, arrival.y],
        destination: undefined, status: '已抵达', verb: roomActivity(trip.destination)?.visual.verb, route: [] }
    })
    if (arrived) this.settleStudents()
  }

  private settleStudents() {
    // Previous published frames keep their seat claims and positions.
    this.students = this.students.map(student => ({ ...student }))
    settleStudents(this.graph, this.students)
  }

  private animate = (now: number) => {
    this.animation = 0
    if (now - this.lastUpdate >= FRAME_INTERVAL_MS) {
      this.advance(now)
      this.publish()
      this.lastUpdate = now
    }
    if (this.journeys.size) this.animation = requestAnimationFrame(this.animate)
  }

  dispose() {
    cancelAnimationFrame(this.animation)
    this.journeys.clear()
    this.listeners.clear()
  }
}
