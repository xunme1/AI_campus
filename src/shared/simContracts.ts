import type { CampusTopology } from '../campusRoutes'
import type { CampusWeather, CampusWorldFrame, StudentFrame } from './protocol'
import type { StudentPersona } from './students'
export type { StudentPersona } from './students'

export const SLOT_MINUTES = 10
export const TICKS_PER_DAY = 144
export const BASE_MS_PER_TICK = 2000

/** Half-open interval [startTick, endTick) in one simulation day. */
export interface ScheduleStep {
  startTick: number
  endTick: number
  slots: number
  locale: string
  eventId: string
  args: Record<string, unknown>
  note?: string
}

export interface ValidationIssue {
  /** Zero-based index, schedule.length for an unfilled tail, or -1 for a whole-plan issue. */
  stepIndex: number
  code: string
  message: string
}

export interface ScheduleValidationResult {
  ok: boolean
  issues: ValidationIssue[]
}

export interface InterruptedTrip {
  fromLocale: string
  targetLocale: string
  totalSlots: number
  remainingSlots: number
  /** Fraction of the original route already travelled, also used to resume its animation. */
  elapsedRatio: number
}

export interface ActionHistoryEntry {
  day: number
  tick: number
  locale: string
  eventId: string
  text: string
}

export interface SocialRelation {
  score: number
  tag: string
  impression: string
}

export interface StudentKernelSnapshot extends StudentFrame {
  persona?: StudentPersona
  providerId?: string
  verb: string
  hunger: number
  energy: number
  schedule: ScheduleStep[]
  activeStepIndex: number
  actionHistory: ActionHistoryEntry[]
  interruptedTrip?: InterruptedTrip
  validationAttempts: number
  lastValidationErrors: ValidationIssue[]
}

export interface WorldMeta {
  day: number
  tickInDay: number
  slotMinutes: typeof SLOT_MINUTES
  ticksPerDay: typeof TICKS_PER_DAY
  running: boolean
  msPerTick: number
  barrierStatus: 'ready' | 'planning'
  barrierSummary: string
  thinkingAgentIds?: string[]
}

export interface PlannerContext {
  day: number
  currTick: number
  currLocale: string
  student: Pick<StudentKernelSnapshot, 'id' | 'name' | 'dorm' | 'hunger' | 'energy'>
  topology: CampusTopology
  weather: CampusWeather
  interruptedTrip?: InterruptedTrip
  nearbyAgentIds?: readonly string[]
  requestedDestination?: string
}

type ProposedSchedule = ScheduleStep[] | Promise<ScheduleStep[]>

export interface PlannerPort {
  planDay(ctx: PlannerContext, previousErrors?: ValidationIssue[]): ProposedSchedule
  replanRemaining(ctx: PlannerContext, previousErrors?: ValidationIssue[]): ProposedSchedule
}

export interface KernelWorldFrame extends CampusWorldFrame {
  students: readonly StudentKernelSnapshot[]
}

export type ServerToClientMsg =
  | { type: 'snapshot'; frame: KernelWorldFrame; meta: WorldMeta }
  | { type: 'frame'; frame: CampusWorldFrame }
  | { type: 'error'; message: string }

export type ClientToServerMsg =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'step_once' }
  | { type: 'set_speed'; speed: 1 | 2 | 5 }
  | { type: 'set_weather'; weather: CampusWeather }
  | { type: 'interrupt_agent'; agentId: string; reason?: string }
  | { type: 'reset_day'; startTick?: number }
  | { type: 'move'; agentId: string; destination: string }
  | { type: 'speak'; agentId: string }
