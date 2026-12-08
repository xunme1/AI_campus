import type { CampusWeather, VillagerLook } from './shared/protocol'
import { CampusRoutes, type CampusTopology, type Point } from './campusRoutes'

export interface StudentFrame {
  id: string
  name: string
  gender: '男' | '女'
  major: string
  dorm: string
  look: VillagerLook
  /** Locale ID and unfolded map coordinates, including inside buildings. */
  locale: string
  position: Point
  status: string
  destination?: string
  /** Ordered topology edge IDs for the planned walk. */
  route: readonly string[]
  thought?: { sequence: number; text: string }
}

/** Complete serializable snapshot. A transport should discard duplicate or older ticks. */
export interface CampusWorldFrame {
  tick: number
  minutes: number
  weather: CampusWeather
  students: readonly StudentFrame[]
}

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
  dispatch(command: CampusCommand): void
  dispose(): void
}

interface Profile {
  name: string
  gender: StudentFrame['gender']
  major: string
  line: string
  look: VillagerLook
}

const profiles: Profile[] = [
  { name: '林知遥', gender: '女', major: '建筑学', line: '想把图书馆的窗子画进速写本。',
    look: { hair: 'bob', outfit: 'book', top: '#648572', bottom: '#354852', accent: '#ede2b9', collar: '#fcf0da',
      hair_color: '#372e30', eye_color: '#513f3a', skin: '#f1cdb2', clip: true, ornament: '#f2cc60' } },
  { name: '陈子谦', gender: '男', major: '计算机科学', line: '昨天那道题，我好像有新思路了。',
    look: { hair: 'split', outfit: 'hoodie', top: '#527c9d', bottom: '#37435a', accent: '#d7e3ea',
      hair_color: '#242733', eye_color: '#43382c', skin: '#ddb795', face: 'glasses' } },
  { name: '沈若宁', gender: '女', major: '生物科学', line: '镜湖岸边的树，好像又抽新芽了。',
    look: { hair: 'ponytail', outfit: 'overalls', top: '#e0b37a', bottom: '#51756c', accent: '#c06c4d',
      hair_color: '#50362e', eye_color: '#574534', skin: '#f0caaa', ornament: '#bc725a' } },
  { name: '周明远', gender: '男', major: '城乡规划', line: '从广场走到操场要经过几处路口？',
    look: { hair: 'crop', outfit: 'jacket', top: '#bd684d', bottom: '#363e4e', accent: '#eacba9', collar: '#f7e6ca',
      hair_color: '#302722', eye_color: '#4e4036', skin: '#daae89' } },
  { name: '许清禾', gender: '女', major: '汉语言文学', line: '下节课前，刚好能去借那本诗集。',
    look: { hair: 'bun', outfit: 'cardigan', top: '#937197', bottom: '#48516a', accent: '#e9b3a2', collar: '#f7e7d7',
      hair_color: '#493137', eye_color: '#594046', skin: '#f2d4b9', ornament: '#d8b693' } },
  { name: '陆嘉树', gender: '男', major: '环境工程', line: '等跑完两圈，去食堂吃碗热面。',
    look: { hair: 'spiky', outfit: 'tee', top: '#b38a49', bottom: '#375552', accent: '#ecdfbf',
      hair_color: '#39322d', eye_color: '#513a2e', skin: '#cfa485' } },
]

const MS_PER_WALKING_MINUTE = 800
const FRAME_INTERVAL_MS = 100

export function campusStudents(graph: CampusRoutes): StudentFrame[] {
  return profiles.map((profile, i) => {
    const ordinal = String(i + 1).padStart(2, '0')
    const dorm = 'home_' + ordinal
    const entry = graph.nodes.get(graph.locales.get(dorm)!.arrival_node)!
    return { id: 'student_' + ordinal, name: profile.name, gender: profile.gender, major: profile.major,
      look: profile.look, dorm, locale: dorm, position: [entry.x, entry.y], status: '自由活动', route: [] }
  })
}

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
        const thought = { sequence: this.tick + 1, text: profiles[index].line }
        this.students = this.students.map(member => member.id === student.id ? { ...member, thought } : member)
      } else {
        const destination = this.graph.locales.get(command.destination)
        if (!destination) return
        const now = performance.now()
        // Sample before replanning so a redirect between ticks starts at the actual walking position.
        this.advance(now)
        const current = this.students[index]
        const active = this.journeys.get(current.id)
        const from = active && this.graph.sample(active.legs, (now - active.started) / MS_PER_WALKING_MINUTE)
        const start = from ?? this.graph.locales.get(current.locale)!.arrival_node
        const legs = this.graph.plan(start, destination.arrival_node)
        if (!legs) throw new Error('找不到通往' + destination.name + '的步行路线')
        this.journeys.set(current.id, { legs, destination: destination.id, started: now })
        const moving = { ...current, destination: destination.id, status: '步行中', route: legs.map(leg => leg.edge.id) }
        this.students = this.students.map(member => member.id === current.id ? moving : member)
        this.advance(now)
        if (this.journeys.size && !this.animation) this.animation = requestAnimationFrame(this.animate)
      }
    }
    this.publish()
  }

  private advance(now: number) {
    if (!this.journeys.size) return
    this.students = this.students.map(student => {
      const trip = this.journeys.get(student.id)
      if (!trip) return student
      const sample = this.graph.sample(trip.legs, (now - trip.started) / MS_PER_WALKING_MINUTE)
      if (sample) return { ...student, locale: sample.locale, position: sample.position }
      this.journeys.delete(student.id)
      const arrival = this.graph.nodes.get(this.graph.locales.get(trip.destination)!.arrival_node)!
      return { ...student, locale: trip.destination, position: [arrival.x, arrival.y],
        destination: undefined, status: '已抵达', route: [] }
    })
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
