import { randomUUID } from 'node:crypto'
import { defaultPersonas } from '../src/shared/students'
import type { ScheduleStep } from '../src/shared/simContracts'
import { DEFAULT_STATE_DIR, readState, writeState } from './stateFiles'

export interface EnvironmentMemory {
  id: string
  day: number
  tick: number
  locale: string
  eventId: string
  summary: string
  details: Record<string, unknown>
}

export interface DialogueMemory {
  topic?: string
  introductions?: { studentId: string; name?: string; major?: string; hobbies?: string[] }[]
  sharedFactIds?: string[]
  slots?: number
  id: string
  day: number
  tick: number
  locale: string
  peerIds: string[]
  summary: string
  lines: string[]
}

export interface DreamSummary {
  nightOfDay: number
  summary: string
  fuzzyHighlights: string[]
  unresolvedWishes: string[]
  createdAt: string
}

export interface MemoryStep extends ScheduleStep {
  status: 'completed' | 'active' | 'planned' | 'cancelled'
  reason?: string
}

export interface DayRecord {
  day: number
  /** Stable through retries; changes when the user restarts the same calendar day. */
  dayId: string
  todaySchedule: MemoryStep[]
  environmentMemories: EnvironmentMemory[]
  dialogueMemories: DialogueMemory[]
}

export interface StudentMemory extends DayRecord {
  dreamSummaries: DreamSummary[]
  archivedDays: DayRecord[]
}

function emptyDay(day: number): DayRecord {
  return { day, dayId: randomUUID(), todaySchedule: [], environmentMemories: [], dialogueMemories: [] }
}

export class MemoryStore {
  private readonly students = new Map<string, StudentMemory>()
  constructor(private readonly stateDir: string | null = DEFAULT_STATE_DIR,
      readonly roster: () => typeof defaultPersonas = () => defaultPersonas) {
    for (const { id } of defaultPersonas) {
      const saved = readState<StudentMemory>(stateDir, 'students/' + id + '.json')
      this.students.set(id, saved ?? { ...emptyDay(1), archivedDays: [], dreamSummaries: [] })
    }
  }

  private student(id: string) {
    const memory = this.students.get(id)
    if (!memory) throw new Error('找不到这位同学的记忆')
    return memory
  }

  private save(id: string, memory: StudentMemory) {
    writeState(this.stateDir, 'students/' + id + '.json', memory)
    this.students.set(id, memory)
  }

  private today(id: string, day: number) {
    const memory = this.student(id)
    if (memory.day !== day) throw new Error(`记忆日期为第 ${memory.day} 天，无法写入第 ${day} 天`)
    return memory
  }

  get(id: string): StudentMemory { return structuredClone(this.student(id)) }
  /** Also covers earlier portions of today archived by a manual reflection. */
  dialogues(id: string): readonly DialogueMemory[] {
    const memory = this.student(id)
    const rows = [...memory.archivedDays.flatMap(day => day.dialogueMemories), ...memory.dialogueMemories]
    return [...new Map(rows.map(entry => [entry.id, entry])).values()]
  }

  experiences(id: string, since = 1): EnvironmentMemory[] {
    const memory = this.student(id)
    return [...memory.archivedDays.filter(day => day.day >= since).flatMap(day => day.environmentMemories),
      ...memory.environmentMemories]
  }

  lastDream(id: string) { return this.student(id).dreamSummaries.at(-1) }

  active(id: string): Omit<StudentMemory, 'archivedDays'> {
    const { archivedDays: _archive, ...active } = this.student(id)
    return structuredClone(active)
  }

  dayId(id: string, day: number) {
    return this.today(id, day).dayId
  }

  latestDay() { return Math.max(...[...this.students.values()].map(record => record.day)) }

  resetAll(day = 1) {
    for (const id of this.students.keys()) {
      this.save(id, { ...emptyDay(day), archivedDays: [], dreamSummaries: [] })
    }
  }

  /** Explicit restart at a day boundary. Earlier days belong to the same timeline. */
  resetDay(id: string, day: number) {
    const previous = this.student(id)
    this.save(id, { ...emptyDay(day), archivedDays: previous.archivedDays.filter(d => d.day < day),
      dreamSummaries: previous.dreamSummaries.filter(d => d.nightOfDay < day) })
  }

  syncSchedule(id: string, day: number, schedule: readonly ScheduleStep[], activeIndex: number, active = true) {
    const memory = this.today(id, day)
    // A replan can replace the live array with only its remaining steps.
    const firstTick = schedule[0]?.startTick ?? 144
    const retained = memory.todaySchedule.filter(s => s.status === 'cancelled' || (s.status === 'completed' && s.endTick <= firstTick))
    const steps = schedule.map((step, i): MemoryStep => ({
      ...structuredClone(step), status: i < activeIndex ? 'completed' : i === activeIndex && active ? 'active' : 'planned',
    }))
    const todaySchedule = [...retained, ...steps].sort((a, b) => a.startTick - b.startTick)
    if (JSON.stringify(todaySchedule) !== JSON.stringify(memory.todaySchedule)) this.save(id, { ...memory, todaySchedule })
  }

  cancelStep(id: string, day: number, step: ScheduleStep, reason: string) {
    const memory = this.today(id, day)
    if (memory.todaySchedule.some(s => s.status === 'cancelled' && s.reason === reason && s.startTick === step.startTick &&
      s.eventId === step.eventId && s.endTick === step.endTick && s.args.appointment_id === step.args.appointment_id)) return
    const todaySchedule = memory.todaySchedule.filter(s => !(s.startTick === step.startTick && s.status !== 'cancelled'))
    todaySchedule.push({ ...structuredClone(step), status: 'cancelled', reason })
    this.save(id, { ...memory, todaySchedule: todaySchedule.sort((a, b) => a.startTick - b.startTick) })
  }

  recordEnvironment(id: string, record: Omit<EnvironmentMemory, 'id'>, eventKey?: string) {
    const memory = this.today(id, record.day)
    const existing = eventKey && memory.environmentMemories.find(entry => entry.id === eventKey)
    if (existing) return structuredClone(existing)
    const entry = { ...structuredClone(record), id: eventKey ?? randomUUID() }
    this.save(id, { ...memory, environmentMemories: [...memory.environmentMemories, entry] })
    return structuredClone(entry)
  }

  recordDialogue(id: string, record: Omit<DialogueMemory, 'id'>, eventKey?: string) {
    const memory = this.today(id, record.day)
    const existing = eventKey && memory.dialogueMemories.find(entry => entry.id === eventKey)
    if (existing) return structuredClone(existing)
    if (!Array.isArray(record.peerIds) || !record.peerIds.length ||
        record.peerIds.some(peer => peer === id || !this.students.has(peer))) throw new Error('请指定有效的对话同学')
    if (typeof record.summary !== 'string' || !Array.isArray(record.lines) ||
        record.lines.some(line => typeof line !== 'string')) throw new Error('对话记录应含摘要和逐句文本')
    const entry = { ...structuredClone(record), peerIds: [...new Set(record.peerIds)], id: eventKey ?? randomUUID() }
    this.save(id, { ...memory, dialogueMemories: [...memory.dialogueMemories, entry] })
    return structuredClone(entry)
  }

  archivedDay(id: string, day: number) {
    const record = this.student(id).archivedDays.find(d => d.day === day)
    return record && structuredClone(record)
  }

  pendingDreamDays(id: string) {
    const memory = this.student(id)
    const reflected = new Set(memory.dreamSummaries.map(d => d.nightOfDay))
    return memory.archivedDays.filter(day => !reflected.has(day.day)).map(day => day.day)
  }

  /** The date can turn over while a student is awake. Keep the day for their next sleep. */
  archiveDay(id: string, day: number) {
    this.archive(id, day, true)
  }

  archiveNight(id: string, dream: DreamSummary, advanceDay = true) {
    this.archive(id, dream.nightOfDay, advanceDay, dream)
  }

  saveArchivedDream(id: string, dream: DreamSummary) {
    const memory = this.student(id)
    if (!memory.archivedDays.some(day => day.day === dream.nightOfDay)) throw new Error('找不到需要回顾的往日记录')
    if (!memory.dreamSummaries.some(d => d.nightOfDay === dream.nightOfDay)) {
      this.save(id, { ...memory, dreamSummaries: [...memory.dreamSummaries, structuredClone(dream)].sort((a, b) => a.nightOfDay - b.nightOfDay) })
    }
  }

  private archive(id: string, day: number, advanceDay: boolean, dream?: DreamSummary) {
    const memory = this.today(id, day)
    const { dayId, todaySchedule, environmentMemories, dialogueMemories } = memory
    const previous = memory.archivedDays.find(record => record.day === day)
    // A manual daytime reflection may have archived an earlier portion of this day.
    // The live schedule is maintained through that reflection; the two event logs are disjoint.
    const archived: DayRecord = { day, dayId, todaySchedule,
      environmentMemories: [...(previous?.environmentMemories ?? []), ...environmentMemories],
      dialogueMemories: [...(previous?.dialogueMemories ?? []), ...dialogueMemories],
    }
    this.save(id, {
      ...(advanceDay ? emptyDay(day + 1) : { ...emptyDay(day), dayId, todaySchedule }),
      archivedDays: [...memory.archivedDays.filter(record => record.day !== day), archived],
      dreamSummaries: dream && !memory.dreamSummaries.some(d => d.nightOfDay === day)
        ? [...memory.dreamSummaries, structuredClone(dream)] : memory.dreamSummaries,
    })
  }
}
