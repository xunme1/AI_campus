import { readFileSync } from 'node:fs'
import { CampusRoutes, type CampusTopology, type Point } from '../src/campusRoutes'
import { campusEventRegistry, type EventRuntimeContext } from '../src/events'
import type { CampusWeather, StudentFrame } from '../src/shared/protocol'
import { settleStudents } from '../src/shared/studentPlaces'
import { campusStudents } from '../src/shared/students'
import {
  BASE_MS_PER_TICK, SLOT_MINUTES, TICKS_PER_DAY,
  type ClientToServerMsg, type KernelWorldFrame, type PlannerPort, type ScheduleStep,
  type ServerToClientMsg, type StudentKernelSnapshot, type WorldMeta, type PlannerContext,
} from '../src/shared/simContracts'
import { MockPlanner, planFallbackSegment } from './mockPlanner'
import { runValidationBarrier } from './validator'
import { ScheduleTools } from './scheduleTools'
import { LlmPlanner, type SparsePlannerPort } from './llm/planner'
import type { PlanningInput } from './llm/prompts'
import { LlmConfigStore } from './llm/config'
import { OpenAiCompatibleClient } from './llm/client'
import { MemoryStore, type DialogueMemory } from './memoryStore'
import { PersonaStore } from './personas'
import { RelationshipStore } from './relationships'
import { WorldStateStore } from './worldState'
import { dream_consolidate } from './dream'
import { readState, writeState } from './stateFiles'

export interface EngineOptions {
  startTick?: number
  msPerTick?: number
  planner?: PlannerPort | SparsePlannerPort
  sparse?: boolean
  stateDir?: string | null
  fetchImpl?: typeof fetch
  env?: NodeJS.ProcessEnv
  topology?: CampusTopology
}

interface Checkpoint {
  mapHash: string
  day: number
  tick: number
  weather: CampusWeather
  students: StudentKernelSnapshot[]
  walks: [string, Omit<Walk, 'legs'>][]
  awaitingWake: string[]
  pending?: 'midnight' | { decisions: string[]; fraction: number; destination?: string }
}

async function mapConcurrent<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = []
  let next = 0
  async function worker() {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker))
  return results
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
  private readonly sparsePlanner?: SparsePlannerPort
  readonly config: LlmConfigStore
  private readonly client: OpenAiCompatibleClient
  readonly memory: MemoryStore
  readonly relationships: RelationshipStore
  private readonly personas: PersonaStore
  private readonly world: WorldStateStore
  private readonly stateDir: string | null
  private readonly awaitingWake = new Set<string>()
  private readonly initialTick: number
  private readonly baseMs: number
  private readonly walks = new Map<string, Walk>()
  private readonly listeners = new Set<(message: ServerToClientMsg) => void>()
  private pending: Promise<void> = Promise.resolve()
  private initialization: Promise<void> = Promise.resolve()
  private timer?: ReturnType<typeof setInterval>
  private timerStepPending = false
  private fraction = 0
  private anchor = performance.now()
  private frameSequence = 0
  private bubbleSequence = 0
  private lastCommittedFrame?: KernelWorldFrame

  static async create(options: EngineOptions = {}) {
    const engine = CampusSimulationEngine.start(options)
    await engine.ready()
    return engine
  }

  /** The server can accept subscriptions while the first students are considering their day. */
  static start(options: EngineOptions = {}) {
    const engine = new CampusSimulationEngine(options)
    engine.initialization = engine.enqueue(async () => {
      if (engine.sparsePlanner) {
        if (!await engine.restore()) await engine.beginSparseDay(engine.initialTick, engine.memory.latestDay(), true)
        engine.checkpoint()
      } else await engine.plan(engine.students, engine.initialTick, 1)
      engine.publishSnapshot()
    })
    return engine
  }

  ready() { return this.initialization }

  private constructor(options: EngineOptions) {
    this.topology = options.topology ?? JSON.parse(readFileSync(new URL('../public/campus_topology.json', import.meta.url), 'utf8'))
    this.routes = new CampusRoutes(this.topology)
    this.initialTick = validStart(options.startTick ?? 45)
    this.baseMs = options.msPerTick ?? BASE_MS_PER_TICK
    if (!Number.isFinite(this.baseMs) || this.baseMs <= 0) throw new Error('每帧播放时间必须大于零')
    // Embedded engines are isolated by default. The HTTP server supplies its project state directory.
    this.stateDir = options.stateDir ?? null
    this.personas = new PersonaStore(this.stateDir)
    this.memory = new MemoryStore(this.stateDir)
    this.world = new WorldStateStore(this.topology, this.stateDir)
    this.relationships = new RelationshipStore(this.personas.all(), this.stateDir)
    this.config = options.planner instanceof LlmPlanner ? options.planner.client.config :
      new LlmConfigStore({ stateDir: this.stateDir, env: options.env })
    this.client = options.planner instanceof LlmPlanner ? options.planner.client :
      new OpenAiCompatibleClient(this.config, { fetchImpl: options.fetchImpl })
    this.planner = options.planner && 'planDay' in options.planner ? options.planner : new MockPlanner()
    this.sparsePlanner = options.planner && 'planGap' in options.planner ? options.planner :
      options.sparse ? new LlmPlanner(this.client) : undefined
    this.meta = { day: 1, tickInDay: this.initialTick, slotMinutes: SLOT_MINUTES, ticksPerDay: TICKS_PER_DAY,
      running: false, msPerTick: this.baseMs, barrierStatus: 'planning', barrierSummary: '正在校验今日日程' }
    this.students = this.freshStudents()
  }

  private freshStudents(): StudentKernelSnapshot[] {
    return campusStudents(this.routes, this.personas.all()).map(student => ({ ...student, persona: this.personas.get(student.id),
      providerId: this.config.providerIdFor(student.id), verb: '歇脚', hunger: 30, energy: 75,
      schedule: [], activeStepIndex: 0, actionHistory: [], validationAttempts: 0, lastValidationErrors: [] }))
  }

  private enqueue<T>(task: () => Promise<T> | T) {
    const next = this.pending.then(task)
    this.pending = next.then(() => {}, () => {})
    return next
  }

  private checkpoint(pending?: Checkpoint['pending']) {
    if (!this.stateDir || !this.sparsePlanner || (!pending && this.meta.barrierStatus !== 'ready')) return
    const data: Checkpoint = { mapHash: this.topology.map_hash, day: this.meta.day, tick: this.meta.tickInDay,
      weather: this.weather, students: this.students, awaitingWake: [...this.awaitingWake], pending,
      walks: [...this.walks].map(([id, { legs: _legs, ...walk }]) => [id, walk]) }
    writeState(this.stateDir, 'clock.json', data)
  }

  private async restore() {
    const data = readState<Checkpoint>(this.stateDir, 'clock.json')
    if (!data) return false
    if (data.mapHash !== this.topology.map_hash) throw new Error('校园存档与当前地图版本不一致')
    this.students = data.students
    Object.assign(this.meta, { day: data.day, tickInDay: data.tick, barrierStatus: 'ready', barrierSummary: '已恢复校园日程' })
    this.weather = data.weather
    for (const id of data.awaitingWake) this.awaitingWake.add(id)
    for (const [id, walk] of data.walks) {
      const legs = this.routes.plan(this.routes.locales.get(walk.from)!.arrival_node, this.routes.locales.get(walk.target)!.arrival_node)!
      this.walks.set(id, { ...walk, legs })
    }
    for (const student of this.students) {
      this.refreshMetadata(student)
      this.bubbleSequence = Math.max(this.bubbleSequence, student.thought?.sequence ?? 0)
    }
    if (data.pending === 'midnight') await this.finishNight()
    else if (data.pending) {
      await this.activateSparse(data.pending.decisions.map(id => this.findStudent(id)), data.pending.fraction, data.pending.destination)
    }
    return true
  }

  private refreshMetadata(student: StudentKernelSnapshot) {
    const persona = this.personas.get(student.id)
    const { name, gender, major, dorm, look } = persona
    Object.assign(student, { name, gender, major, dorm, look, persona, providerId: this.config.providerIdFor(student.id) })
  }

  getStudents() {
    return this.students.map(({ id, status, providerId }) => ({ ...this.personas.get(id), status, providerId }))
  }
  getWorldState() { return this.world.snapshot(this.meta.day) }
  getRelationships() { return this.relationships.all() }
  getStudentMemory(id: string) { return { ...this.memory.active(id), relationships: this.relationships.getRelationships(id) } }
  getLlmConfig() { return this.config.getPublic() }

  updatePersona(id: string, patch: unknown) {
    return this.enqueue(async () => {
      const student = this.findStudent(id)
      const previous = this.personas.get(id)
      const persona = this.personas.update(id, patch)
      this.refreshMetadata(student)
      this.relationships.refreshPersona(persona)
      if (this.sparsePlanner) {
        // Moving rooms affects future bed reservations. The student finishes any current rest where they are.
        if (previous.dorm !== persona.dorm) {
          student.schedule = student.schedule.filter((step, index) => {
            if (index <= student.activeStepIndex || step.eventId !== 'sleep_in_dorm' || step.locale === persona.dorm) return true
            this.memory.cancelStep(id, this.meta.day, step, '换了宿舍，重新安排就寝地点')
            return false
          })
          this.syncMemory(student)
        }
        const current = student.schedule[student.activeStepIndex]
        if (previous.wakeTick !== persona.wakeTick && this.awaitingWake.has(id) && current?.eventId === 'sleep_in_dorm') {
          const tick = this.meta.tickInDay
          const end = Math.max(tick, persona.wakeTick)
          student.schedule = this.morningSleep(student, student.schedule[0].startTick, end)
          await this.activateSparse([student], this.clockFraction())
        }
      }
      this.checkpoint()
      this.publishSnapshot()
      return persona
    })
  }

  updateLlmConfig(input: unknown) {
    return this.enqueue(() => {
      const config = this.config.replace(input)
      for (const student of this.students) this.refreshMetadata(student)
      this.publishSnapshot()
      return config
    })
  }

  recordDialogue(id: string, record: Omit<DialogueMemory, 'id'>) {
    return this.enqueue(() => {
      const entry = this.memory.recordDialogue(id, record)
      this.publishSnapshot()
      return entry
    })
  }

  private plannerContext(student: StudentKernelSnapshot, requestedDestination?: string): PlannerContext {
    const { id, name, dorm, hunger, energy } = student
    const currLocale = student.interruptedTrip?.fromLocale ?? student.locale
    return { day: this.meta.day, currTick: this.meta.tickInDay, currLocale, student: { id, name, dorm, hunger, energy },
      weather: this.weather, topology: this.topology, requestedDestination, interruptedTrip: student.interruptedTrip,
      nearbyAgentIds: this.students.filter(peer => peer.id !== id && !peer.destination && peer.locale === currLocale).map(p => p.id) }
  }

  private syncMemory(student: StudentKernelSnapshot, active = true) {
    this.memory.syncSchedule(student.id, this.meta.day, student.schedule, student.activeStepIndex, active)
  }

  /** First/last partial slots belong to an overnight sleep which spans both daily ledgers. */
  private morningSleep(student: StudentKernelSnapshot, tick: number, wake: number) {
    const steps: ScheduleStep[] = []
    let start = tick
    while (start < wake) {
      const remaining = wake - start
      const slots = remaining === 55 ? 53 : Math.min(54, remaining)
      steps.push({ startTick: start, endTick: start + slots, slots, locale: student.locale, eventId: 'sleep_in_dorm',
        args: { slots }, note: '还在睡，等闹钟响' })
      start += slots
    }
    return steps
  }

  private async beginSparseDay(tick: number, day: number, initial: boolean) {
    Object.assign(this.meta, { day, tickInDay: tick })
    this.world.snapshot(day)
    this.walks.clear()
    this.lastCommittedFrame = undefined
    for (const student of this.students) {
      const slept = student.schedule.at(-1)?.eventId === 'sleep_in_dorm'
      const wake = this.personas.get(student.id).wakeTick
      this.awaitingWake.add(student.id)
      student.schedule = (initial && student.locale === student.dorm) || slept ? this.morningSleep(student, tick, wake) : []
      student.activeStepIndex = 0
      if (!initial) student.actionHistory = []
    }
    await this.activateSparse()
  }

  private thinking(agents: StudentKernelSnapshot[], summary: string) {
    this.meta.barrierStatus = 'planning'
    this.meta.barrierSummary = summary
    this.meta.thinkingAgentIds = agents.map(s => s.id)
    this.publishSnapshot()
  }

  private async dreams(agents: StudentKernelSnapshot[], advanceDay: boolean) {
    this.thinking(agents, agents.map(s => s.name).join('、') + '正在梦里回顾这一天…')
    await mapConcurrent(agents, this.config.maxConcurrency, async student => {
      await this.dreamFor(student, this.meta.day, advanceDay)
    })
  }

  private dreamFor(student: StudentKernelSnapshot, day: number, advanceDay: boolean) {
    return dream_consolidate({ persona: this.personas.get(student.id), day,
      memory: this.memory, relationships: this.relationships, client: this.sparsePlanner ? this.client : undefined, advanceDay })
  }

  private async finishNight() {
    const day = this.meta.day
    const sleepers = this.students.filter(s => s.schedule.at(-1)?.eventId === 'sleep_in_dorm')
    for (const student of this.students) {
      if (!sleepers.includes(student) && this.memory.active(student.id).day === day) this.memory.archiveDay(student.id, day)
    }
    if (sleepers.length) await this.dreams(sleepers, true)
    if (this.sparsePlanner) await this.beginSparseDay(0, day + 1, false)
    else await this.plan(this.students, 0, day + 1)
    this.lastCommittedFrame = undefined
  }

  runNightlyDreams() {
    return this.enqueue(async () => {
      const fraction = this.clockFraction()
      this.anchorAt(fraction)
      try { await this.dreams(this.students, false) }
      finally {
        Object.assign(this.meta, { barrierStatus: 'ready', barrierSummary: '梦境整理完毕', thinkingAgentIds: [] })
        this.anchorAt(fraction)
        this.publishSnapshot()
      }
    })
  }

  private async decide(student: StudentKernelSnapshot, requestedDestination?: string) {
    const ctx = this.plannerContext(student, requestedDestination)
    const draft = new ScheduleTools(ctx, student.schedule)
    const input: PlanningInput = { ...ctx, persona: this.personas.get(student.id), schedule: draft.schedule,
      memory: this.memory.active(student.id), relationships: this.relationships.getRelationships(student.id), world: this.getWorldState() }
    let attempts = 0
    let errors: string[] = []
    if (ctx.currTick < 135 && !requestedDestination) {
      try {
        const decide = this.awaitingWake.has(student.id) ? 'planWakeUp' : 'planGap'
        const result = await this.sparsePlanner![decide](input, draft.execute)
        attempts = result.attempts
        errors = result.errors
      } catch {
        errors = ['规划器暂时不可用，已采用本地安排。']
      }
    }
    if (!draft.schedule.some(step => step.startTick === ctx.currTick)) {
      const steps = planFallbackSegment(ctx, draft.schedule, input.world.timetable)
      const result = draft.execute('plan_schedule_segment', { steps })
      if (!result.ok) throw new Error('本地日程未通过校验：' + result.message)
    }
    return { student, draft, attempts, errors }
  }

  /** The clock stays at this decision boundary until every student's private draft is ready. */
  private async activateSparse(candidates = this.students, fraction = 0, requestedDestination?: string) {
    this.anchorAt(fraction)
    const tick = this.meta.tickInDay
    for (const student of candidates) {
      const chat = student.schedule.find(s => s.startTick === tick && s.eventId === 'initiate_chat')
      if (!chat) continue
      const available = campusEventRegistry.validateCall(chat.eventId, this.context(student, chat), chat.args)
      if (!available.ok) {
        this.memory.cancelStep(student.id, this.meta.day, chat, available.reason)
        student.schedule = student.schedule.filter(s => s !== chat)
      }
    }
    const needsPlan = candidates.filter(student =>
      !student.schedule.some(s => s.startTick <= tick && tick < s.endTick))
    this.checkpoint({ decisions: candidates.map(s => s.id), fraction, destination: requestedDestination })
    if (needsPlan.length) {
      this.thinking(needsPlan, needsPlan.map(s => s.name).join('、') + '正在思考接下来的安排…')
      const decisions = await mapConcurrent(needsPlan, this.config.maxConcurrency, student => this.decide(student, requestedDestination))
      for (const { student, draft, attempts, errors } of decisions) {
        this.awaitingWake.delete(student.id)
        this.commitEdits(student, draft)
        student.validationAttempts = attempts
        student.lastValidationErrors = errors.map(message => ({ stepIndex: -1, code: 'planning_feedback', message }))
      }
    }
    const sleeping = candidates.filter(student => student.schedule.some(s =>
      s.eventId === 'sleep_in_dorm' && s.startTick <= tick && tick < s.endTick) && this.memory.pendingDreamDays(student.id).length)
    if (sleeping.length) {
      this.thinking(sleeping, sleeping.map(s => s.name).join('、') + '在梦里回想前一天的事…')
      await mapConcurrent(sleeping, this.config.maxConcurrency, async student => {
        for (const day of this.memory.pendingDreamDays(student.id)) await this.dreamFor(student, day, false)
      })
    }
    Object.assign(this.meta, { barrierStatus: 'ready', thinkingAgentIds: [], barrierSummary: '日程已就绪' })
    for (const student of candidates) {
      student.activeStepIndex = student.schedule.findIndex(step => step.startTick <= tick && tick < step.endTick)
      this.startAction(student, fraction)
      this.syncMemory(student)
    }
    this.settleStudents()
    this.anchorAt(fraction)
  }

  private commitEdits(student: StudentKernelSnapshot, draft: ScheduleTools) {
    for (const { step, reason } of draft.removed) this.memory.cancelStep(student.id, this.meta.day, step, reason)
    student.schedule = draft.schedule
  }

  applyScheduleTool(id: string, name: string, args: unknown) {
    return this.enqueue(() => {
      if (!this.sparsePlanner) return { ok: false, covered: true, message: '原子日程工具需要启用分段规划。' }
      const student = this.findStudent(id)
      const active = student.schedule[student.activeStepIndex]
      const draft = new ScheduleTools(this.plannerContext(student), student.schedule, active)
      const result = draft.execute(name, args)
      if (result.ok) {
        this.commitEdits(student, draft)
        student.activeStepIndex = student.schedule.indexOf(active)
        this.syncMemory(student)
        this.checkpoint()
        this.publishSnapshot()
      }
      return result
    })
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
    for (const student of agents) {
      this.startAction(student, fraction)
      this.syncMemory(student)
    }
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
    this.world.observeSlot(student, step, this.meta.day, endTick, this.memory)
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
    this.world.finishStep(student, step, this.meta.day, this.memory)
    this.remember(student, step, walk ? `已抵达${this.localeName(walk.target)}` : `完成${step.note ?? event.name}`, endTick)
    student.activeStepIndex++
  }

  private async advanceOneTick() {
    const endTick = this.meta.tickInDay + 1
    const midnight = endTick === TICKS_PER_DAY
    if (midnight) this.lastCommittedFrame = this.snapshot()
    // Make simultaneous publications visible to every reader, in either roster order.
    const publishing = (student: StudentKernelSnapshot) =>
      Number(student.schedule[student.activeStepIndex].eventId === 'post_campus_bulletin')
    const finished: StudentKernelSnapshot[] = []
    for (const student of [...this.students].sort((a, b) => publishing(b) - publishing(a))) {
      if (student.schedule[student.activeStepIndex].endTick === endTick) finished.push(student)
      this.consumeSlot(student, endTick)
    }
    if (midnight) {
      for (const student of this.students) this.syncMemory(student)
      this.checkpoint('midnight')
      await this.finishNight()
    } else {
      this.meta.tickInDay = endTick
      this.anchorAt(0)
      if (finished.length) {
        if (this.sparsePlanner) {
          for (const student of finished) this.syncMemory(student, false)
          await this.activateSparse(finished)
        }
        else {
          for (const student of finished) {
            this.startAction(student, 0)
            this.syncMemory(student)
          }
          this.settleStudents()
        }
      }
    }
    this.checkpoint()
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
    if (this.sparsePlanner && !campusEventRegistry.get(step.eventId)?.interruptible) throw new Error('当前活动不可打断')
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
      if (this.sparsePlanner) {
        const anchor = student.schedule[student.activeStepIndex + 1]
        const latest = anchor ? anchor.startTick - this.topology.slots_10min[destination][anchor.locale] :
          TICKS_PER_DAY - this.topology.slots_10min[destination][student.dorm] - 2
        if (this.meta.tickInDay + needed > latest) throw new Error('绕行后赶不上接下来的安排')
      }
    }
    campusEventRegistry.get(step.eventId)?.handlers?.onInterrupt?.(this.context(student, step), step.args, reason,
      this.meta.tickInDay - step.startTick)
    if (walk) student.position = this.positionOf(student, fraction).position
    student.interruptedTrip = interrupted
    this.remember(student, step, `打断${student.verb}，${reason}`)
    if (this.sparsePlanner) {
      this.memory.cancelStep(id, this.meta.day, step, reason)
      student.schedule.splice(student.activeStepIndex, 1)
      this.walks.delete(id)
      await this.activateSparse([student], fraction, destination)
    } else await this.plan([student], this.meta.tickInDay, this.meta.day, { fraction, requestedDestination: destination })
    this.say(student, interrupted ? `刚才${reason}，日程排好了，继续去${this.localeName(interrupted.targetLocale)}。`
      : `刚才${reason}，接下来的日程已经排好了。`)
    this.checkpoint()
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
        for (const s of this.students) this.memory.resetDay(s.id, 1)
        if (this.sparsePlanner) {
          this.students = this.freshStudents()
          await this.beginSparseDay(tick, 1, true)
          this.checkpoint()
        } else await this.plan(this.freshStudents(), tick, 1)
        this.publishSnapshot()
      })
      case 'set_speed': return this.enqueue(() => {
        this.anchorAt(this.clockFraction())
        this.meta.msPerTick = this.baseMs / command.speed
        this.publishSnapshot()
      })
      case 'set_weather': return this.enqueue(() => {
        this.weather = command.weather
        this.checkpoint()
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
