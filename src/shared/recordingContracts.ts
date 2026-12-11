import type { StudentMemory } from '../../server/memoryStore'
import type { Relationship } from '../../server/relationships'
import type { PublicWorldState } from '../../server/worldState'
import type { CampusWeather } from './protocol'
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

export type CompactStudentDelta = Partial<Omit<StudentKernelSnapshot, 'schedule' | 'actionHistory'>> & {
  schedule?: CompactArray<StudentKernelSnapshot['schedule'][number]>
  actionHistory?: CompactArray<StudentKernelSnapshot['actionHistory'][number]>
  $unset?: string[]
}

export interface CompactTickFrame {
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
