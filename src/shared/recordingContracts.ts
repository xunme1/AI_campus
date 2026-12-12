import type { StudentMemory } from '../../server/memoryStore'
import type { Relationship } from '../../server/relationships'
import type { PublicWorldState } from '../../server/worldState'
import type { CampusWeather } from './protocol'
import type { CampusActivity } from './activities'
import type { ActiveChatSummary, SLOT_MINUTES, SocialAppointmentSummary, StudentKernelSnapshot, TICKS_PER_DAY } from './simContracts'

export type PersonalMemoryView = Omit<StudentMemory, 'archivedDays'> & { relationships: Record<string, Relationship> }

export interface RecordingMarker {
  id: string
  frameIndex: number
  day: number
  tickInDay: number
  kind: 'chat' | 'appointment' | 'missed' | 'poster' | 'dream'
  title: string
  participantIds: string[]
  locale?: string
}

export interface RecordedWalk {
  studentId: string
  from: string
  target: string
  minutes: number
  totalSlots: number
  startRatio: number
  startTime: number
  endTick: number
}

export interface RecordedChatCue {
  chatId: string
  speakerId: string
  speakerName: string
  text: string
  round: number
}

export interface RecordedTickFrame {
  timetableVersion?: number
  activities?: CampusActivity[]
  index: number
  day: number
  tickInDay: number
  /** Present when a social event or a recording starts between whole ticks. */
  slotFraction?: number
  weather: CampusWeather
  students: StudentKernelSnapshot[]
  walks: RecordedWalk[]
  appointments: SocialAppointmentSummary[]
  activeChats: ActiveChatSummary[]
  chatLinesInSlot: RecordedChatCue[]
  memories: Record<string, PersonalMemoryView>
  relationships: Record<string, Record<string, Relationship>>
  bulletinBoards: PublicWorldState['bulletinBoards']
}

export interface RecordingSummary {
  /** Only the current world's rolling capture can be discarded by a reset. */
  temporary?: boolean
  kernelVersion?: string
  id: string
  title: string
  createdAt: string
  updatedAt: string
  mapHash: string
  status: 'recording' | 'saved'
  frameCount: number
  startDay: number
  startTick: number
  endDay: number
  endTick: number
  markerCount: number
  chatCount: number
  appointmentCount: number
  dreamCount: number
  modelsUsed: Record<string, string>
  fileSizeBytes?: number
}

export interface CampusRecording extends RecordingSummary {
  schemaVersion: 1
  slotMinutes: typeof SLOT_MINUTES
  ticksPerDay: typeof TICKS_PER_DAY
  markers: RecordingMarker[]
  frames: RecordedTickFrame[]
}

/** Lossless sparse patch for an array relative to the previous frame's array. */
export interface SparseArrayDelta<T> {
  $len: number
  $set: [number, T][]
}

export type CompactArray<T> = T[] | SparseArrayDelta<T>

export interface CompactPersonalMemoryDelta {
  day?: number
  dayId?: string
  todaySchedule?: CompactArray<PersonalMemoryView['todaySchedule'][number]>
  environmentMemories?: CompactArray<PersonalMemoryView['environmentMemories'][number]>
  dialogueMemories?: CompactArray<PersonalMemoryView['dialogueMemories'][number]>
  dreamSummaries?: CompactArray<PersonalMemoryView['dreamSummaries'][number]>
}

export const studentArrays = ['schedule', 'actionHistory', 'goals', 'knownFacts', 'decisionLog', 'perceptions', 'activityOptions'] as const
type StudentArrayKey = typeof studentArrays[number]
export type CompactStudentDelta = Partial<Omit<StudentKernelSnapshot, StudentArrayKey>> & {
  [K in StudentArrayKey]?: CompactArray<NonNullable<StudentKernelSnapshot[K]>[number]>
} & {
  $unset?: string[]
}

export interface CompactTickFrame {
  timetableVersion?: number
  activities?: CompactArray<CampusActivity>
  index: number
  day: number
  tickInDay: number
  slotFraction?: number
  weather: CampusWeather
  students: CompactStudentDelta[]
  walks: RecordedWalk[]
  appointments?: CompactArray<SocialAppointmentSummary>
  activeChats: ActiveChatSummary[]
  chatLinesInSlot: RecordedChatCue[]
  memories?: Record<string, CompactPersonalMemoryDelta>
  relationships?: Record<string, Record<string, Relationship>>
  bulletinBoards?: PublicWorldState['bulletinBoards']
}

export interface CompactCampusRecording extends RecordingSummary {
  schemaVersion: 2
  slotMinutes: typeof SLOT_MINUTES
  ticksPerDay: typeof TICKS_PER_DAY
  markers: RecordingMarker[]
  frames: CompactTickFrame[]
}

export type StoredCampusRecording = CampusRecording | CompactCampusRecording
