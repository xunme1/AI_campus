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
