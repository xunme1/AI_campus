import type { Relationship } from '../../server/relationships'
import type {
  CampusRecording, CompactCampusRecording, CompactPersonalMemoryDelta, CompactStudentDelta,
  CompactTickFrame, PersonalMemoryView, RecordedTickFrame, SparseArrayDelta,
} from './recordingContracts'
import type { StudentKernelSnapshot } from './simContracts'
import { studentArrays } from './recordingContracts'

const isStudentArray = (key: string): key is typeof studentArrays[number] =>
  studentArrays.some(field => field === key)

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false
    return true
  }
  if (Array.isArray(b)) return false
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const ak = Object.keys(ao)
  const bk = Object.keys(bo)
  if (ak.length !== bk.length) return false
  for (const key of ak) {
    if (!Object.hasOwn(bo, key) || !deepEqual(ao[key], bo[key])) return false
  }
  return true
}

function isArrayDelta<T>(value: unknown): value is SparseArrayDelta<T> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    typeof (value as SparseArrayDelta<T>).$len === 'number' &&
    Array.isArray((value as SparseArrayDelta<T>).$set)
}

function encodeArray<T>(prev: readonly T[] | undefined, cur: readonly T[]): T[] | SparseArrayDelta<T> | undefined {
  if (prev && deepEqual(prev, cur)) return undefined
  if (!prev) return [...cur]
  const changes: [number, T][] = []
  for (let i = 0; i < cur.length; i++) {
    if (i >= prev.length || !deepEqual(prev[i], cur[i])) changes.push([i, cur[i]])
  }
  if (changes.length < cur.length || (cur.length === 0 && prev.length > 0 && changes.length === 0)) {
    return { $len: cur.length, $set: changes }
  }
  return [...cur]
}

function decodeArray<T>(prev: readonly T[] | undefined, encoded: T[] | SparseArrayDelta<T> | undefined): T[] {
  if (encoded === undefined) return prev ? [...prev] : []
  if (Array.isArray(encoded)) return [...encoded]
  if (!isArrayDelta<T>(encoded)) throw new Error('录像数组增量格式无效。')
  const len = encoded.$len
  if (!Number.isSafeInteger(len) || len < 0 || len > (prev?.length ?? 0) + encoded.$set.length)
    throw new Error('录像数组长度无效。')
  const base = prev ? prev.slice(0, len) : []
  while (base.length < len) base.push(undefined as unknown as T)
  for (const entry of encoded.$set) {
    if (!Array.isArray(entry) || entry.length !== 2) throw new Error('录像数组补丁格式无效。')
    const [index, value] = entry
    if (!Number.isSafeInteger(index) || index < 0 || index >= len) throw new Error('录像数组补丁越界。')
    base[index] = value
  }
  return base
}

/** Losslessly encodes a full tick frame against the previous full frame. */
export function compactFrame(frame: RecordedTickFrame, prev?: RecordedTickFrame): CompactTickFrame {
  const out: CompactTickFrame = {
    index: frame.index,
    ...(frame.timetableVersion !== undefined && { timetableVersion: frame.timetableVersion }),
    day: frame.day,
    tickInDay: frame.tickInDay,
    ...(frame.slotFraction !== undefined ? { slotFraction: frame.slotFraction } : {}),
    weather: frame.weather,
    walks: frame.walks,
    activeChats: frame.activeChats,
    chatLinesInSlot: frame.chatLinesInSlot,
    students: [],
  }

  const appointments = encodeArray(prev?.appointments, frame.appointments)
  if (appointments !== undefined) out.appointments = appointments
  if (frame.activities) {
    const activities = encodeArray(prev?.activities, frame.activities)
    if (activities !== undefined) out.activities = activities
  }

  if (!prev || !deepEqual(prev.bulletinBoards, frame.bulletinBoards)) {
    out.bulletinBoards = frame.bulletinBoards
  }

  // Diff relationships per (studentId, peerId)
  const relDiff: Record<string, Record<string, Relationship>> = {}
  for (const [sid, peerMap] of Object.entries(frame.relationships)) {
    const prevPeers = prev?.relationships[sid]
    const changedPeers: Record<string, Relationship> = {}
    for (const [peerId, rel] of Object.entries(peerMap)) {
      if (!prevPeers || !deepEqual(prevPeers[peerId], rel)) changedPeers[peerId] = rel
    }
    if (Object.keys(changedPeers).length) relDiff[sid] = changedPeers
  }
  if (Object.keys(relDiff).length) out.relationships = relDiff

  // Diff memories per student without duplicating relationships (derived from frame.relationships[sid])
  const memDiff: Record<string, CompactPersonalMemoryDelta> = {}
  for (const [sid, mem] of Object.entries(frame.memories)) {
    const prevMem = prev?.memories[sid]
    const delta: CompactPersonalMemoryDelta = {}
    if (!prevMem || prevMem.day !== mem.day) delta.day = mem.day
    if (!prevMem || prevMem.dayId !== mem.dayId) delta.dayId = mem.dayId
    const todaySchedule = encodeArray(prevMem?.todaySchedule, mem.todaySchedule)
    if (todaySchedule !== undefined) delta.todaySchedule = todaySchedule
    const env = encodeArray(prevMem?.environmentMemories, mem.environmentMemories)
    if (env !== undefined) delta.environmentMemories = env
    const dlg = encodeArray(prevMem?.dialogueMemories, mem.dialogueMemories)
    if (dlg !== undefined) delta.dialogueMemories = dlg
    const dreams = encodeArray(prevMem?.dreamSummaries, mem.dreamSummaries)
    if (dreams !== undefined) delta.dreamSummaries = dreams
    if (Object.keys(delta).length) memDiff[sid] = delta
  }
  if (Object.keys(memDiff).length) out.memories = memDiff

  // Diff students per index
  out.students = frame.students.map((student, i) => {
    const prevStudent = prev?.students[i]
    const delta: CompactStudentDelta = {}
    const sObj = student as unknown as Record<string, unknown>
    const pObj = prevStudent as unknown as Record<string, unknown> | undefined
    for (const [key, value] of Object.entries(sObj)) {
      if (value === undefined) continue
      if (isStudentArray(key)) {
        const enc = encodeArray<unknown>(prevStudent?.[key], value as unknown[])
        if (enc !== undefined) Object.assign(delta, { [key]: enc })
      } else if (!pObj || !deepEqual(pObj[key], value)) {
        ;(delta as Record<string, unknown>)[key] = value
      }
    }
    if (pObj) {
      const removed = Object.keys(pObj).filter(key => pObj[key] !== undefined && sObj[key] === undefined)
      if (removed.length) delta.$unset = removed
    }
    return delta
  })

  return out
}

/** Losslessly inflates a compact v2 frame using the previous inflated frame. */
export function inflateFrame(compact: CompactTickFrame, prev?: RecordedTickFrame): RecordedTickFrame {
  const appointments = decodeArray(prev?.appointments, compact.appointments)
  const bulletinBoards = compact.bulletinBoards !== undefined
    ? compact.bulletinBoards
    : prev?.bulletinBoards ?? { plaza_bulletin_board: [], lecture_bulletin: [] }

  const relationships: Record<string, Record<string, Relationship>> = {}
  const relStudentIds = new Set([
    ...Object.keys(prev?.relationships ?? {}),
    ...Object.keys(compact.relationships ?? {}),
  ])
  for (const sid of relStudentIds) {
    const base = prev?.relationships[sid]
    const patch = compact.relationships?.[sid]
    relationships[sid] = patch ? { ...(base ?? {}), ...patch } : (base ?? {})
  }

  const memories: Record<string, PersonalMemoryView> = {}
  const memStudentIds = new Set([
    ...Object.keys(prev?.memories ?? {}),
    ...Object.keys(compact.memories ?? {}),
  ])
  for (const sid of memStudentIds) {
    const base = prev?.memories[sid]
    const patch = compact.memories?.[sid]
    if (!patch && base) {
      memories[sid] = base.relationships === relationships[sid]
        ? base
        : { ...base, relationships: relationships[sid] ?? {} }
    } else {
      memories[sid] = {
        day: patch?.day ?? base?.day ?? compact.day,
        dayId: patch?.dayId ?? base?.dayId ?? '',
        todaySchedule: decodeArray(base?.todaySchedule, patch?.todaySchedule),
        environmentMemories: decodeArray(base?.environmentMemories, patch?.environmentMemories),
        dialogueMemories: decodeArray(base?.dialogueMemories, patch?.dialogueMemories),
        dreamSummaries: decodeArray(base?.dreamSummaries, patch?.dreamSummaries),
        relationships: relationships[sid] ?? {},
      }
    }
  }

  const students: StudentKernelSnapshot[] = compact.students.map((delta, i) => {
    const base = prev?.students[i]
    const merged: Record<string, unknown> = base ? { ...base } : {}
    if (delta.$unset) {
      for (const key of delta.$unset) delete merged[key]
    }
    for (const [key, value] of Object.entries(delta)) {
      if (key === '$unset' || value === undefined) continue
      merged[key] = isStudentArray(key) ? decodeArray<unknown>(base?.[key], delta[key]) : value
    }
    // Older recordings have no goals, known facts or log. Keep those fields absent.
    merged.schedule ??= []
    merged.actionHistory ??= []
    return merged as unknown as StudentKernelSnapshot
  })

  return {
    index: compact.index,
    ...(compact.timetableVersion !== undefined && { timetableVersion: compact.timetableVersion }),
    day: compact.day,
    tickInDay: compact.tickInDay,
    ...(compact.slotFraction !== undefined ? { slotFraction: compact.slotFraction } : {}),
    weather: compact.weather,
    ...((compact.activities || prev?.activities) && { activities: decodeArray(prev?.activities, compact.activities) }),
    students,
    walks: compact.walks,
    appointments,
    activeChats: compact.activeChats,
    chatLinesInSlot: compact.chatLinesInSlot,
    memories,
    relationships,
    bulletinBoards,
  }
}

export function compactRecording(recording: CampusRecording): CompactCampusRecording {
  const frames: CompactTickFrame[] = []
  let prev: RecordedTickFrame | undefined
  for (const frame of recording.frames) {
    frames.push(compactFrame(frame, prev))
    prev = frame
  }
  return { ...recording, schemaVersion: 2, frames }
}

/** Transparently accepts both legacy v1 and compact v2 recordings and returns hydrated v1 frames. */
export function inflateRecording(raw: CampusRecording | CompactCampusRecording): CampusRecording {
  if (raw.schemaVersion === 1) return raw
  const frames: RecordedTickFrame[] = []
  let prev: RecordedTickFrame | undefined
  for (const frame of raw.frames) {
    const full = inflateFrame(frame, prev)
    frames.push(full)
    prev = full
  }
  return { ...raw, schemaVersion: 1, frames }
}
