import { TICKS_PER_DAY, type ActiveChatSummary, type SocialAppointmentSummary } from '../src/shared/simContracts'
import { DEFAULT_STATE_DIR, readState, writeState } from './stateFiles'

export interface SocialAppointment extends SocialAppointmentSummary {
  invitedIds: string[]
  acceptedIds: string[]
  declinedIds: string[]
  attendeeIds: string[]
  graceSlots: number
  maxParticipants: number
  cancelReason?: string
  missedByIds?: string[]
  createdAt: string
}

export type PairCooldown = Record<string, { day: number; untilTick: number }>
export interface ChatLine {
  speakerId: string
  speakerName: string
  text: string
  round: number
  tick: number
}

export interface ActiveChatSession extends ActiveChatSummary {
  /** Manual encounters may begin between playback frames of the first slot. */
  startFraction?: number
  lines: ChatLine[]
  ended: boolean
  endReason?: string
  appointmentIds: string[]
}

export interface SocialSnapshot {
  appointments: SocialAppointment[]
  activeChats: ActiveChatSession[]
  cooldowns: PairCooldown
}

const empty = (): SocialSnapshot => ({ appointments: [], activeChats: [], cooldowns: {} })
const pairKey = (a: string, b: string) => [a, b].sort().join('::')

export class SocialStore {
  private data: SocialSnapshot

  constructor(private readonly stateDir: string | null = DEFAULT_STATE_DIR) {
    const saved = readState<SocialSnapshot>(stateDir, 'social.json')
    this.data = saved ?? empty()
    if (!saved) writeState(stateDir, 'social.json', this.data)
  }

  private commit(next: SocialSnapshot) {
    writeState(this.stateDir, 'social.json', next)
    this.data = next
  }

  snapshot() { return structuredClone(this.data) }
  restore(snapshot: SocialSnapshot) { this.commit(structuredClone(snapshot)) }
  reset() { this.commit(empty()) }

  appointmentsForDay(day: number) {
    return structuredClone(this.data.appointments.filter(a => a.day === day))
  }

  appointment(id: string) {
    const a = this.data.appointments.find(a => a.id === id)
    return a && structuredClone(a)
  }

  activeChatsFor(day: number) {
    return structuredClone(this.data.activeChats.filter(chat => chat.day === day))
  }

  /** Animation frames read one line per pair, even after many days of appointments. */
  playbackLines(day: number, tick: number, fraction: number) {
    return this.data.activeChats.flatMap(chat => {
      if (chat.day !== day) return []
      const lines = chat.lines.filter(line => line.tick === tick)
      if (!lines.length) return []
      const start = chat.startTick === tick ? chat.startFraction ?? 0 : 0
      const progress = (fraction - start) / (1 - start)
      const line = lines[Math.min(lines.length - 1, Math.max(0, Math.floor(progress * lines.length)))]
      const peerId = line.speakerId === chat.initiatorId ? chat.responderId : chat.initiatorId
      return [{ chatId: chat.id, peerId, line: { ...line } }]
    })
  }

  activeAppointmentsFor(studentId: string, day: number) {
    return structuredClone(this.data.appointments.filter(a => a.day === day && a.participantIds.includes(studentId)
      && (a.status === 'accepted' || a.status === 'active')).sort((a, b) => a.startTick - b.startTick))
  }

  isOnCooldown(a: string, b: string, day: number, tick: number) {
    const mark = this.data.cooldowns[pairKey(a, b)]
    return !!mark && day >= mark.day && (day - mark.day) * TICKS_PER_DAY + tick < mark.untilTick
  }

  setCooldown(a: string, b: string, day: number, untilTick: number) {
    this.commit({ ...this.data, cooldowns: { ...this.data.cooldowns, [pairKey(a, b)]: { day, untilTick } } })
  }

  saveAppointment(appointment: SocialAppointment) {
    const appointments = this.data.appointments.filter(item => item.id !== appointment.id)
    appointments.push(structuredClone(appointment))
    this.commit({ ...this.data, appointments })
  }

  saveChat(chat: ActiveChatSession) {
    const activeChats = this.data.activeChats.filter(item => item.id !== chat.id)
    if (!chat.ended) activeChats.push(structuredClone(chat))
    this.commit({ ...this.data, activeChats })
  }
}
