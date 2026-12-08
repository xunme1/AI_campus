import { readFileSync } from 'node:fs'
import { CampusRoutes, type CampusTopology, type Point } from '../src/campusRoutes'
import { campusEventRegistry, type EventRuntimeContext } from '../src/events'
import type { CampusWeather, StudentFrame } from '../src/shared/protocol'
import { settleStudents } from '../src/shared/studentPlaces'
import { campusStudents } from '../src/shared/students'
import {
  BASE_MS_PER_TICK, SLOT_MINUTES, TICKS_PER_DAY,
  type ClientToServerMsg, type KernelWorldFrame, type PlannerPort, type ScheduleStep,
  type ServerToClientMsg, type StudentKernelSnapshot, type WorldMeta,
} from '../src/shared/simContracts'
import { MockPlanner } from './mockPlanner'
import { runValidationBarrier } from './validator'

interface EngineOptions {
  startTick?: number
  msPerTick?: number
  planner?: PlannerPort
  topology?: CampusTopology
}

type Legs = NonNullable<ReturnType<CampusRoutes['plan']>>
interface Walk {
  legs: Legs
  minutes: number
  from: string
  target: string
  totalSlots: number
  startRatio: number
  /** Fractional start preserves the position when interrupted between clock ticks. */
  startTime: number
  endTick: number
}

const bounded = (value: number) => Math.max(0, Math.min(100, value))
const isTravel = (step: ScheduleStep) => step.eventId === 'move_to' || step.eventId === 'resume_move'
function validStart(tick: number) {
  if (!Number.isInteger(tick) || tick < 0 || tick >= TICKS_PER_DAY) throw new Error('起始帧必须是 0～143 的整数')
  return tick
}

/** Logical time and physiology change only inside serialized whole-slot transitions. */
export class CampusSimulationEngine {
  readonly topology: CampusTopology
  readonly routes: CampusRoutes
  readonly meta: WorldMeta
  students: StudentKernelSnapshot[]
  weather: CampusWeather = 'clear'
  private readonly planner: PlannerPort
  private readonly initialTick: number
  private readonly baseMs: number
  private readonly walks = new Map<string, Walk>()
  private readonly listeners = new Set<(message: ServerToClientMsg) => void>()
  private pending: Promise<void> = Promise.resolve()
  private timer?: ReturnType<typeof setInterval>
  private timerStepPending = false
  private fraction = 0
  private anchor = performance.now()
  private frameSequence = 0
  private bubbleSequence = 0
  private lastCommittedFrame?: KernelWorldFrame

  static async create(options: EngineOptions = {}) {
    const engine = new CampusSimulationEngine(options)
    await engine.plan(engine.students, engine.initialTick, 1)
    return engine
  }

  private constructor(options: EngineOptions) {
    this.topology = options.topology ?? JSON.parse(readFileSync(new URL('../public/campus_topology.json', import.meta.url), 'utf8'))
    this.routes = new CampusRoutes(this.topology)
    this.initialTick = validStart(options.startTick ?? 45)
    this.baseMs = options.msPerTick ?? BASE_MS_PER_TICK
    if (!Number.isFinite(this.baseMs) || this.baseMs <= 0) throw new Error('每帧播放时间必须大于零')
    this.planner = options.planner ?? new MockPlanner()
    this.meta = { day: 1, tickInDay: this.initialTick, slotMinutes: SLOT_MINUTES, ticksPerDay: TICKS_PER_DAY,
      running: false, msPerTick: this.baseMs, barrierStatus: 'planning', barrierSummary: '正在校验今日日程' }
    this.students = this.freshStudents()
  }

  private freshStudents(): StudentKernelSnapshot[] {
    return campusStudents(this.routes).map(student => ({ ...student, verb: '歇脚', hunger: 30, energy: 75,
      schedule: [], activeStepIndex: 0, actionHistory: [], validationAttempts: 0, lastValidationErrors: [] }))
  }

  private enqueue(task: () => Promise<void> | void) {
    const next = this.pending.then(task)
    this.pending = next.catch(() => {})
    return next
  }

  private clockFraction() {
    if (!this.meta.running || this.meta.barrierStatus === 'planning') return this.fraction
    return Math.min(1, this.fraction + (performance.now() - this.anchor) / this.meta.msPerTick)
  }

  private anchorAt(fraction: number) {
    this.fraction = fraction
    this.anchor = performance.now()
  }

  private async plan(agents: StudentKernelSnapshot[], tick: number, day: number,
      replan?: { fraction: number; requestedDestination?: string }) {
    const fraction = replan?.fraction ?? 0
    this.anchorAt(fraction)
    this.meta.barrierStatus = 'planning'
    this.meta.barrierSummary = `正在校验${agents.length}位同学的日程`
    this.publishSnapshot()
    // Stage tomorrow's clock separately. Observers stay at 23:50 until all proposals pass.
    const meta = { ...this.meta, day, tickInDay: tick }
    const worldStudents = replan ? this.students : agents
    await runValidationBarrier({ meta, students: worldStudents, topology: this.topology,
      weather: this.weather, replan: Boolean(replan), requestedDestination: replan?.requestedDestination },
      agents.map(student => student.id), this.planner)
    if (!replan) {
      this.students = worldStudents
      this.walks.clear()
    }
    Object.assign(this.meta, { day, tickInDay: tick, barrierStatus: 'ready', barrierSummary: meta.barrierSummary })
    for (const student of agents) this.startAction(student, fraction)
    this.settleStudents()
    this.lastCommittedFrame = undefined
    this.anchorAt(fraction)
  }

  private localeName = (id: string) => this.routes.locales.get(id)?.name ?? id

  private pointAt(locale: string): Point {
    const node = this.routes.nodes.get(this.routes.locales.get(locale)!.arrival_node)!
    return [node.x, node.y]
  }

  private say(student: StudentKernelSnapshot, text: string) {
    student.thought = { sequence: ++this.bubbleSequence, text }
  }

  private remember(student: StudentKernelSnapshot, step: ScheduleStep, text: string, tick = this.meta.tickInDay) {
    student.actionHistory.push({ day: this.meta.day + Math.floor(tick / TICKS_PER_DAY), tick: tick % TICKS_PER_DAY,
      eventId: step.eventId, locale: student.locale, text })
  }

  private context(student: StudentKernelSnapshot, step: ScheduleStep): EventRuntimeContext {
    return { agentId: student.id, agentName: student.name, locale: student.locale, tick: this.meta.tickInDay,
      weather: this.weather, hunger: student.hunger, energy: student.energy,
      nearbyAgentIds: this.students.filter(peer => peer.id !== student.id && !this.walks.has(peer.id) && peer.locale === student.locale).map(peer => peer.id),
      availablePropIds: this.routes.locales.get(student.locale)!.props.map(prop => prop.id),
      travelSlots: (from, to) => this.topology.slots_10min[from]?.[to], localeName: this.localeName,
      emitBubble: text => this.say(student, text), recordMemory: text => this.remember(student, step, text),
      applyNeeds: ({ hunger = 0, energy = 0 }) => {
        student.hunger = bounded(student.hunger + hunger)
        student.energy = bounded(student.energy + energy)
      },
    }
  }

  private actionBubble(student: StudentKernelSnapshot, step: ScheduleStep) {
    const template = campusEventRegistry.get(step.eventId)!.visual.bubbleTemplate
    if (typeof template === 'function') return template(this.context(student, step), step.args)
    return template?.replace(/\{(\w+)\}/g, (match, key: string) => String(step.args[key] ?? match))
  }

  private startAction(student: StudentKernelSnapshot, fraction: number) {
    const step = student.schedule[student.activeStepIndex]
    const event = campusEventRegistry.get(step.eventId)!
    this.walks.delete(student.id)
    student.destination = undefined
    student.route = []
    student.verb = event.visual.verb
    student.status = student.verb
    if (isTravel(step)) {
      delete student.seatPropId
      const trip = step.eventId === 'resume_move' ? student.interruptedTrip : undefined
      const from = trip?.fromLocale ?? step.locale
      const target = String(step.args.target_locale)
      const legs = this.routes.plan(this.routes.locales.get(from)!.arrival_node, this.routes.locales.get(target)!.arrival_node)
      if (!legs?.length) throw new Error(`校园路网缺少从${this.localeName(from)}到${this.localeName(target)}的步行路线`)
      const minutes = legs.reduce((sum, leg) => sum + Math.abs(leg.end - leg.start) * leg.edge.minutes, 0)
      this.walks.set(student.id, { legs, minutes, from, target, totalSlots: trip?.totalSlots ?? step.slots,
        startRatio: trip?.elapsedRatio ?? 0, startTime: step.startTick + fraction, endTick: step.endTick })
      student.destination = target
      student.route = legs.map(leg => leg.edge.id)
      student.status = '步行中'
      student.position = this.positionOf(student, fraction).position
    }
    const bubble = this.actionBubble(student, step)
    if (bubble) this.say(student, bubble)
    event.handlers?.onStart?.(this.context(student, step), step.args)
  }

  private settleStudents() {
    settleStudents(this.routes, this.students,
      student => campusEventRegistry.get(student.schedule[student.activeStepIndex].eventId))
  }

  private walkRatio(walk: Walk, fraction: number) {
    const time = this.meta.tickInDay + fraction
    const firstBoundary = Math.min(walk.endTick, Math.floor(walk.startTime) + 1)
    // A walk requested mid-slot starts at the student's actual position. Reach the first
    // slot marker at the next clock boundary so a second interruption charges exactly the
    // remaining whole slots, even on a journey scheduled to arrive at midnight.
    const ratioAt = (tick: number) => 1 - (walk.endTick - tick) / walk.totalSlots
    if (time >= firstBoundary) return Math.min(1, ratioAt(time))
    const span = firstBoundary - walk.startTime
    const phase = span <= 0 ? 1 : Math.max(0, (time - walk.startTime) / span)
    return walk.startRatio + (ratioAt(firstBoundary) - walk.startRatio) * phase
  }

  private positionOf(student: StudentKernelSnapshot, fraction: number): Pick<StudentFrame, 'locale' | 'position'> {
    const walk = this.walks.get(student.id)
    if (!walk) return { locale: student.locale, position: student.position }
    const sample = this.routes.sample(walk.legs, walk.minutes * this.walkRatio(walk, fraction))
    return sample ? { locale: sample.locale, position: sample.position } : { locale: walk.target, position: this.pointAt(walk.target) }
  }

  private consumeSlot(student: StudentKernelSnapshot, endTick: number) {
    const step = student.schedule[student.activeStepIndex]
    const event = campusEventRegistry.get(step.eventId)!
    const effects = event.effects
    const ctx = this.context(student, step)
    ctx.applyNeeds({ hunger: effects?.hungerDeltaPerSlot, energy: effects?.energyDeltaPerSlot })
    event.handlers?.onTick?.(this.context(student, step), step.args, endTick - step.startTick, step.slots)
    if (endTick !== step.endTick) {
      if (this.walks.has(student.id)) student.position = this.positionOf(student, 1).position
      return
    }
    ctx.applyNeeds({ hunger: effects?.hungerDeltaOnFinish, energy: effects?.energyDeltaOnFinish })
    const walk = this.walks.get(student.id)
    if (walk) {
      student.locale = walk.target
      student.position = this.pointAt(walk.target)
      student.interruptedTrip = undefined
      student.destination = undefined
      student.route = []
      this.walks.delete(student.id)
    }
    event.handlers?.onFinish?.(this.context(student, step), step.args)
    this.remember(student, step, walk ? `已抵达${this.localeName(walk.target)}` : `完成${step.note ?? event.name}`, endTick)
    student.activeStepIndex++
  }

  private async advanceOneTick() {
    const endTick = this.meta.tickInDay + 1
    if (endTick === TICKS_PER_DAY) {
      this.lastCommittedFrame = this.snapshot()
      const nextStudents = structuredClone(this.students)
      for (const student of nextStudents) this.consumeSlot(student, endTick)
      await this.plan(nextStudents, 0, this.meta.day + 1)
      this.publishSnapshot()
      return
    }
    for (const student of this.students) this.consumeSlot(student, endTick)
    this.meta.tickInDay = endTick
    this.anchorAt(0)
    const starting = this.students.filter(student => student.schedule[student.activeStepIndex].startTick === endTick)
    for (const student of starting) this.startAction(student, 0)
    if (starting.length) this.settleStudents()
    this.publishSnapshot()
  }

  stepTick() { return this.enqueue(() => this.advanceOneTick()) }

  private findStudent(id: string) {
    const student = this.students.find(member => member.id === id)
    if (!student) throw new Error('找不到这位同学')
    return student
  }

  private async interrupt(id: string, reason: string, destination?: string) {
    let fraction = this.clockFraction()
    if (fraction >= 1) {
      // A command can arrive after the slot deadline but before the next animation callback.
      await this.advanceOneTick()
      fraction = 0
    }
    const student = this.findStudent(id)
    const step = student.schedule[student.activeStepIndex]
    const walk = this.walks.get(id)
    const ratio = walk ? this.walkRatio(walk, fraction) : 0
    // A fresh manual destination can replace a walk still at its door. A walk already on the road must finish first.
    const interrupted = walk && (destination === undefined || ratio > 0)
      ? { fromLocale: walk.from, targetLocale: walk.target, totalSlots: walk.totalSlots,
          remainingSlots: Math.max(1, Math.ceil(walk.totalSlots * (1 - ratio) - 1e-10)), elapsedRatio: ratio }
      : undefined
    if (destination !== undefined) {
      if (!this.routes.locales.has(destination)) throw new Error('校园内没有这个目的地')
      const start = interrupted?.targetLocale ?? student.locale
      const needed = (interrupted?.remainingSlots ?? 0) + this.topology.slots_10min[start][destination]
      if (needed > TICKS_PER_DAY - this.meta.tickInDay) throw new Error('今天剩余时间不足以走到目的地')
    }
    campusEventRegistry.get(step.eventId)?.handlers?.onInterrupt?.(this.context(student, step), step.args, reason,
      this.meta.tickInDay - step.startTick)
    if (walk) student.position = this.positionOf(student, fraction).position
    student.interruptedTrip = interrupted
    this.remember(student, step, `打断${student.verb}，${reason}`)
    await this.plan([student], this.meta.tickInDay, this.meta.day, { fraction, requestedDestination: destination })
    this.say(student, interrupted ? `刚才${reason}，日程排好了，继续去${this.localeName(interrupted.targetLocale)}。`
      : `刚才${reason}，接下来的日程已经排好了。`)
    this.publishSnapshot()
  }

  interruptAgent(agentId: string, reason = '临时有事') { return this.enqueue(() => this.interrupt(agentId, reason)) }

  private frame(students: StudentFrame[]) {
    return { tick: ++this.frameSequence, minutes: this.meta.tickInDay * SLOT_MINUTES, weather: this.weather, students }
  }

  snapshot(): KernelWorldFrame {
    if (this.lastCommittedFrame) return { ...structuredClone(this.lastCommittedFrame), tick: ++this.frameSequence }
    const fraction = this.clockFraction()
    const students = this.students.map(student => ({ ...student, ...this.positionOf(student, fraction) }))
    return structuredClone({ ...this.frame(students), students })
  }

  private publish(message: ServerToClientMsg) {
    for (const listener of this.listeners) listener(message)
  }

  private publishSnapshot() {
    if (this.listeners.size) this.publish({ type: 'snapshot', frame: this.snapshot(), meta: { ...this.meta } })
  }

  subscribe(listener: (message: ServerToClientMsg) => void) {
    this.listeners.add(listener)
    listener({ type: 'snapshot', frame: this.snapshot(), meta: { ...this.meta } })
    return () => this.listeners.delete(listener)
  }

  private playbackFrame = () => {
    if (!this.meta.running || this.meta.barrierStatus === 'planning' || this.timerStepPending) return
    const fraction = this.clockFraction()
    if (fraction >= 1) {
      this.timerStepPending = true
      void this.enqueue(async () => {
        if (this.meta.running && this.clockFraction() >= 1) await this.advanceOneTick()
      }).catch((error: Error) => {
        this.setPlaying(false)
        this.publish({ type: 'error', message: error.message })
      }).finally(() => { this.timerStepPending = false })
    } else if (this.walks.size && this.listeners.size) {
      const students = this.students.map(student => {
        const { id, name, gender, major, dorm, look, status, verb, destination, route, thought, seatPropId } = student
        return { id, name, gender, major, dorm, look, status, verb, destination, route, thought, seatPropId,
          ...this.positionOf(student, fraction) }
      })
      this.publish({ type: 'frame', frame: this.frame(students) })
    }
  }

  private setPlaying(running: boolean) {
    if (this.meta.running === running) return
    this.anchorAt(this.clockFraction())
    this.meta.running = running
    if (running) {
      this.timer = setInterval(this.playbackFrame, Math.min(50, this.meta.msPerTick))
      this.timer.unref()
    } else clearInterval(this.timer)
    this.publishSnapshot()
  }

  play() { return this.enqueue(() => this.setPlaying(true)) }
  pause() { return this.enqueue(() => this.setPlaying(false)) }

  dispatch(command: ClientToServerMsg): Promise<void> {
    switch (command.type) {
      case 'play': return this.play()
      case 'pause': return this.pause()
      case 'step_once': return this.stepTick()
      case 'interrupt_agent': return this.interruptAgent(command.agentId, command.reason)
      case 'move': return this.enqueue(() => this.interrupt(command.agentId, '临时调整目的地', command.destination))
      case 'reset_day': return this.enqueue(async () => {
        const tick = validStart(command.startTick ?? this.initialTick)
        this.lastCommittedFrame = this.snapshot()
        await this.plan(this.freshStudents(), tick, 1)
        this.publishSnapshot()
      })
      case 'set_speed': return this.enqueue(() => {
        this.anchorAt(this.clockFraction())
        this.meta.msPerTick = this.baseMs / command.speed
        this.publishSnapshot()
      })
      case 'set_weather': return this.enqueue(() => {
        this.weather = command.weather
        this.publishSnapshot()
      })
      case 'speak': return this.enqueue(() => {
        const student = this.findStudent(command.agentId)
        const step = student.schedule[student.activeStepIndex]
        this.say(student, this.actionBubble(student, step) ?? `我在${this.localeName(student.locale)}，正在${student.verb}。`)
        this.publishSnapshot()
      })
    }
  }

  dispose() {
    clearInterval(this.timer)
    this.meta.running = false
    this.listeners.clear()
  }
}
