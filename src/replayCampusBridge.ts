import type { CampusBridge, CampusCommand } from './campusBridge'
import { CampusRoutes, routeMinutes, walkProgress, type CampusTopology } from './campusRoutes'
import type { CampusWorldFrame } from './shared/protocol'
import type { CampusActivity } from './shared/activities'
import type { CampusRecording, RecordedWalk, RecordingMarker } from './shared/recordingContracts'
import { BASE_MS_PER_TICK, SLOT_MINUTES, TICKS_PER_DAY, type StudentKernelSnapshot, type WorldMeta } from './shared/simContracts'

export type ReplaySpeed = 1 | 2 | 5 | 10
export interface ReplayState {
  recordingId: string
  title: string
  frameIndex: number
  frameCount: number
  playing: boolean
  speed: ReplaySpeed
  day: number
  tickInDay: number
  markers: readonly RecordingMarker[]
}

interface AnimationClock {
  now(): number
  request(callback: FrameRequestCallback): number
  cancel(handle: number): void
}

const animationClock: AnimationClock = {
  now: () => performance.now(),
  request: callback => typeof requestAnimationFrame === 'function' ? requestAnimationFrame(callback) :
    Number(setTimeout(() => callback(performance.now()), 1000 / 60)),
  cancel: handle => typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(handle) : clearTimeout(handle),
}

type FrameListener = (frame: CampusWorldFrame) => void
type MetaListener = (meta: WorldMeta, students: readonly StudentKernelSnapshot[]) => void

export class ReplayCampusBridge implements CampusBridge {
  private readonly routes: CampusRoutes
  private readonly paths = new Map<string, ReturnType<CampusRoutes['plan']>>()
  private readonly frames = new Set<FrameListener>()
  private readonly metadata = new Set<MetaListener>()
  private index = 0
  private speed: ReplaySpeed = 1
  private playing = false
  private disposed = false
  private animation?: number
  private elapsed = 0
  private lastTime = 0
  private sequence = 0

  constructor(private readonly recording: CampusRecording, topology: CampusTopology,
      private readonly clock: AnimationClock = animationClock) {
    if (!recording.frames.length) throw new Error('录像缺少可回放的帧')
    this.routes = new CampusRoutes(topology)
  }

  private get current() { return this.recording.frames[this.index] }
  private get last() { return this.index === this.recording.frames.length - 1 }

  // Multiple social events can share one clock boundary. Give each a playback interval
  // while keeping walkers at the recorded simulation time between those events.
  private slotSpan() {
    const next = this.recording.frames[this.index + 1]
    if (!next) return 0
    const here = this.current
    const delta = (next.day - here.day) * TICKS_PER_DAY + next.tickInDay - here.tickInDay
    return Math.max(0, Math.min(1, delta + (next.slotFraction ?? 0) - (here.slotFraction ?? 0)))
  }

  private duration() { return (this.slotSpan() || 1) * BASE_MS_PER_TICK }

  getState(): ReplayState {
    return { recordingId: this.recording.id, title: this.recording.title, frameIndex: this.index,
      frameCount: this.recording.frames.length, playing: this.playing, speed: this.speed,
      day: this.current.day, tickInDay: this.current.tickInDay, markers: this.recording.markers }
  }

  getStudentMemory(id: string) { return structuredClone(this.current.memories[id]) }
  /** Only index the recorded scenes. Old recordings never borrow today's calendar. */
  getActivityMoments() {
    const moments: { index: number; day: number; tick: number; activity: CampusActivity }[] = []
    const seen = new Set<string>()
    for (const [index, frame] of this.recording.frames.entries()) {
      for (const activity of frame.activities ?? []) {
        if (activity.phase === 'announced' || activity.phase === 'closed') continue
        const daily = activity.kind === 'concert' ? '' : frame.day
        const key = [activity.id, daily, activity.phase, activity.remaining === 0].join('/')
        if (seen.has(key)) continue
        seen.add(key)
        moments.push({ index, day: frame.day, tick: frame.tickInDay, activity })
      }
    }
    return moments
  }
  getRelationships() { return structuredClone(this.current.relationships) }
  getBulletinBoards() { return structuredClone(this.current.bulletinBoards) }
  getChatLinesInSlot() { return structuredClone(this.current.chatLinesInSlot) }

  private meta(): WorldMeta {
    const frame = this.current
    return { day: frame.day, tickInDay: frame.tickInDay, slotMinutes: SLOT_MINUTES, ticksPerDay: TICKS_PER_DAY,
      kernelVersion: this.recording.kernelVersion, timetableVersion: frame.timetableVersion,
      running: this.playing, msPerTick: BASE_MS_PER_TICK / this.speed, barrierStatus: 'ready', barrierSummary: '录像回放',
      appointments: frame.appointments, activeChats: frame.activeChats }
  }

  private sampleWalk(walk: RecordedWalk, time: number) {
    const origin = this.routes.locales.get(walk.from)?.arrival_node
    const target = this.routes.locales.get(walk.target)?.arrival_node
    // An imported recording may refer to a locale removed from this map.
    if (!origin || !target) return
    const key = origin + '/' + target
    if (!this.paths.has(key)) this.paths.set(key, this.routes.plan(origin, target))
    const path = this.paths.get(key)
    if (!path) return
    // Older recordings used another walking speed. Preserve the recorded
    // fraction of the walk, measured against the currently loaded graph.
    const point = this.routes.sample(path, routeMinutes(path) * walkProgress(walk, time))
    if (point) return { position: point.position, locale: point.locale }
    const node = this.routes.nodes.get(target)!
    return { position: [node.x, node.y], locale: walk.target }
  }

  private scene(snap = false): CampusWorldFrame {
    const frame = this.current
    const progress = Math.min(1, this.elapsed / this.duration())
    const time = frame.tickInDay + (frame.slotFraction ?? 0) + progress * this.slotSpan()
    const lines = frame.chatLinesInSlot
    const cueIndex = Math.min(lines.length - 1, Math.floor(progress * lines.length))
    const cue = !snap && (this.playing || this.elapsed > 0) ? lines[cueIndex] : undefined
    const students = frame.students.map(original => {
      const student = { ...original }
      if (progress && !snap) {
        const walk = frame.walks.find(w => w.studentId === student.id)
        if (walk) Object.assign(student, this.sampleWalk(walk, time))
      }
      if (cue?.speakerId === student.id) {
        student.thought = { sequence: -(1 + cueIndex), text: cue.text }
      } else if (cue && (lines.some(line => line.speakerId === student.id) ||
          frame.activeChats.some(chat => chat.id === cue.chatId && [chat.initiatorId, chat.responderId].includes(student.id)))) {
        delete student.thought
      }
      return student
    })
    return { tick: ++this.sequence, minutes: frame.tickInDay * SLOT_MINUTES, weather: frame.weather, students, snap,
      activities: frame.activities }
  }

  subscribe(listener: FrameListener) {
    this.frames.add(listener)
    listener(this.scene(this.elapsed === 0 && !this.playing))
    return () => this.frames.delete(listener)
  }

  subscribeMeta(listener: MetaListener) {
    this.metadata.add(listener)
    listener(this.meta(), this.current.students)
    return () => this.metadata.delete(listener)
  }

  private publish(metaChanged: boolean, snap = false) {
    const frame = this.scene(snap)
    for (const listener of this.frames) listener(frame)
    if (metaChanged) {
      const meta = this.meta()
      for (const listener of this.metadata) listener(meta, this.current.students)
    }
  }

  private advance(now: number) {
    this.elapsed += Math.max(0, now - this.lastTime) * this.speed
    this.lastTime = now
    let changed = false
    while (this.elapsed >= this.duration()) {
      const duration = this.duration()
      changed = true
      if (this.last) {
        this.playing = false
        this.elapsed = duration
        break
      }
      this.elapsed -= duration
      this.index++
      if (this.last && !this.current.chatLinesInSlot.length) {
        this.playing = false
        this.elapsed = 0
        break
      }
    }
    return changed
  }

  private animate = (now: number) => {
    this.animation = undefined
    if (!this.playing) return
    this.publish(this.advance(now))
    if (this.playing) this.animation = this.clock.request(this.animate)
  }

  play() {
    if (this.disposed || this.playing) return
    if (this.last && (this.elapsed >= this.duration() || !this.current.chatLinesInSlot.length)) this.seek(0)
    this.lastTime = this.clock.now()
    this.playing = true
    this.publish(true)
    this.animation = this.clock.request(this.animate)
  }

  pause() {
    if (!this.playing) return
    this.advance(this.clock.now())
    this.playing = false
    if (this.animation !== undefined) this.clock.cancel(this.animation)
    this.animation = undefined
    this.publish(true)
  }

  setSpeed(speed: ReplaySpeed) {
    if (![1, 2, 5, 10].includes(speed) || this.disposed) return
    if (this.playing) this.advance(this.clock.now())
    this.speed = speed
    this.publish(true)
  }

  step(delta: -1 | 1) {
    this.pause()
    this.seek(this.index + delta)
  }

  seek(frameIndex: number) {
    if (!Number.isFinite(frameIndex) || this.disposed) return
    this.index = Math.max(0, Math.min(this.recording.frames.length - 1, Math.trunc(frameIndex)))
    this.elapsed = 0
    this.lastTime = this.clock.now()
    this.publish(true, true)
  }

  dispatch(_command: CampusCommand) { /* Recordings are read-only. */ }

  dispose() {
    this.disposed = true
    this.playing = false
    if (this.animation !== undefined) this.clock.cancel(this.animation)
    this.frames.clear()
    this.metadata.clear()
    this.paths.clear()
  }
}
