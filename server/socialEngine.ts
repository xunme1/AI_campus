import { randomUUID } from 'node:crypto'
import type { CampusLocale, CampusTopology } from '../src/campusRoutes'
import { campusEventRegistry, matchesLocale, type OpenAIFunctionTool } from '../src/events'
import type { CampusWeather, StudentFrame } from '../src/shared/protocol'
import { TICKS_PER_DAY, type InterruptedTrip, type StudentKernelSnapshot, type WorldMeta } from '../src/shared/simContracts'
import type { OpenAiCompatibleClient } from './llm/client'
import {
  APPOINTMENT_RESPONSE_TOOLS, CHAT_ACCEPT_TOOLS, CHAT_TURN_TOOLS, ENCOUNTER_TOOLS,
  buildAppointmentResponsePrompt, buildChatAcceptPrompt, buildChatTurnPrompt,
  buildEncounterDecisionPrompt, buildStudentSystemPrompt, type SocialPromptInput,
} from './llm/prompts'
import type { MemoryStore } from './memoryStore'
import type { RelationshipStore } from './relationships'
import { SocialStore, type ActiveChatSession, type ChatLine, type SocialAppointment } from './socialStore'

type Student = StudentKernelSnapshot
export interface SocialHost {
  students(): Student[]
  runSignal(): AbortSignal
  meta: WorldMeta
  topology: CampusTopology
  weather(): CampusWeather
  position(student: Student): Pick<StudentFrame, 'position' | 'locale'>
  trip(student: Student): InterruptedTrip | undefined
  beginChat(chat: ActiveChatSession): void
  endChat(chat: ActiveChatSession): void
  addAppointment(appointment: SocialAppointment): void
  removeAppointment(appointment: SocialAppointment, reason: string): void
  say(student: Student, text: string): void
}

interface Pair { a: Student; b: Student; locale: string; distance: number; maxSlots: number }
export interface EncounterOutcome {
  ok: boolean
  status: 'started' | 'passed' | 'declined' | 'unavailable'
  message: string
  initiatorId?: string
  responderId?: string
  chatId?: string
}

interface Decision { name: string; args: Record<string, unknown> }
interface Invitation { activityEventId: string; locale: string; title: string; startTick: number; durationSlots: number; pitch: string }

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function casual(text: unknown, fallback: string) {
  const chars = typeof text === 'string' ? [...text.trim()] : []
  return chars.length >= 8 ? chars.slice(0, 25).join('') : fallback
}

const unavailable = (message: string): EncounterOutcome => ({ ok: false, status: 'unavailable', message })
const linesA = [
  '今天走在路上还挺舒服的。', '你平时会在哪儿歇一会儿？', '我有空也喜欢在校园里转转。', '有时候换条路走还挺有意思的。',
  '我最近也想多留点空闲时间。', '你这么一说我倒有个主意。', '下次散步我想带上速写本。', '那我先走啦，回头再碰面。',
]
const linesB = [
  '是呀，出来透口气挺好的。', '我喜欢找个安静的地方坐坐。', '我也是，慢慢走就很轻松。', '说不定还能发现个好地方呢。',
  '我也想给自己留一个空下午。', '是什么主意呀，说来听听。', '听起来不错，到时候给我看看。', '好呀，回头见了再聊。',
]

export class SocialEngine {
  private readonly displayed = new Map<string, ChatLine>()

  constructor(private readonly host: SocialHost, readonly store: SocialStore, private readonly memory: MemoryStore,
    private readonly relationships: RelationshipStore, private readonly client: OpenAiCompatibleClient,
    private readonly rng: () => number = Math.random) {}

  reset() { this.displayed.clear() }

  private student(id: string) {
    return this.host.students().find(person => person.id === id)!
  }

  private place(id: string) {
    return this.host.topology.locales.find(p => p.id === id)
  }

  private distance(from: string, to: string) {
    return from === to ? 0 : this.host.topology.slots_10min[from]?.[to] ?? Infinity
  }

  private travel(student: Student, from: string, to: string) {
    const trip = this.host.trip(student)
    return Math.max(this.distance(from, to), trip ? trip.remainingSlots + this.distance(trip.targetLocale, to) : 0)
  }

  private eligible(s: Student) {
    const active = s.schedule[s.activeStepIndex]
    return !s.chatPartnerId && !s.appointmentId && active?.eventId !== 'sleep_in_dorm' && active?.eventId !== 'attend_class'
  }

  private pair(a: Student, b: Student): Pair | undefined {
    const { day, tickInDay } = this.host.meta
    if (a === b || !this.eligible(a) || !this.eligible(b) || this.store.isOnCooldown(a.id, b.id, day, tickInDay)) return
    const p = this.host.position(a), q = this.host.position(b)
    const distance = Math.hypot(p.position[0] - q.position[0], p.position[1] - q.position[1])
    let locale = p.locale
    if (a.destination || b.destination) {
      if (!a.destination || !b.destination || !p.locale.startsWith('outdoor_') || !q.locale.startsWith('outdoor_') || distance > 160) return
      locale = 'outdoor_road_01'
    } else if (p.locale !== q.locale) return
    let maxSlots = Math.min(locale === 'indoor_library' ? 2 : 4, TICKS_PER_DAY - tickInDay)
    for (const member of [a, b]) {
      const trip = this.host.trip(member)
      if (trip) maxSlots = Math.min(maxSlots, TICKS_PER_DAY - tickInDay - trip.remainingSlots)
      for (const appt of this.store.activeAppointmentsFor(member.id, day)) {
        maxSlots = Math.min(maxSlots, appt.startTick - tickInDay - this.travel(member, locale, appt.locale))
      }
    }
    if (maxSlots < 1) return
    return { a, b, distance, locale, maxSlots }
  }

  private pairs() {
    const pairs: Pair[] = []
    const students = this.host.students()
    for (let i = 0; i < students.length; i++) {
      for (const b of students.slice(i + 1)) {
        const pair = this.pair(students[i], b)
        if (pair) pairs.push(pair)
      }
    }
    return pairs.sort((p, q) => p.distance - q.distance)
  }

  async scan() {
    for (const candidate of this.pairs()) {
      this.host.runSignal().throwIfAborted()
      const pair = this.pair(candidate.a, candidate.b)
      if (!pair) continue
      const { familiarity, affinity } = this.relationships.getRelationships(pair.a.id)[pair.b.id]
      const base = pair.locale === 'indoor_library' ? 0.10 : pair.locale === 'outdoor_road_01' ? 0.22 : 0.32
      const probability = Math.max(0.02, Math.min(0.70, base + familiarity * 0.001 + affinity * 0.002))
      if (this.rng() < probability) await this.encounter(pair)
    }
  }

  async trigger(initiatorId?: string, responderId?: string, planned?: { openingLine: string; maxRounds: number }): Promise<EncounterOutcome> {
    const initiator = initiatorId ? this.student(initiatorId) : undefined
    const responder = responderId ? this.student(responderId) : undefined
    if (initiatorId && !initiator || responderId && !responder) return unavailable('找不到指定的校园同学。')
    if (initiator && responder) {
      if (initiator === responder) return unavailable('请选择两位不同的同学。')
      const pair = this.pair(initiator, responder)
      if (pair) return this.encounter(pair, planned)
      if (this.store.isOnCooldown(initiator.id, responder.id, this.host.meta.day, this.host.meta.tickInDay)) return unavailable('两人才刚碰过面，等一会儿再聊吧。')
      for (const s of [initiator, responder]) {
        const activity = s.schedule[s.activeStepIndex]?.eventId
        if (activity === 'attend_class') return unavailable(`${s.name}正在上课，等下课再聊吧。`)
        if (activity === 'sleep_in_dorm') return unavailable(`${s.name}还在睡觉。`)
        if (s.chatPartnerId || s.appointmentId) return unavailable(`${s.name}正在交谈或赴约。`)
      }
      return unavailable('两人需要同处一地或在路上靠近，还要有足够时间赶上接下来的约定。')
    }
    const pairs = this.pairs()
    const selected = initiator ?? responder
    const nearest = pairs.find(p => p.a === selected || p.b === selected) ?? pairs[0]
    if (!nearest) return unavailable('附近没有可以交谈的同学，等大家下课、到达同一地点后再试。')
    const swap = initiator && nearest.b === initiator || responder && nearest.a === responder
    return this.encounter(swap ? { ...nearest, a: nearest.b, b: nearest.a } : nearest, planned)
  }

  private prompt(s: Student, peer: Student, locale: string, tick: number): SocialPromptInput {
    return { peerName: peer.name, placeName: this.place(locale)?.name ?? locale, day: this.host.meta.day, tick,
      relationship: this.relationships.getRelationships(s.id)[peer.id] }
  }

  private async decide(s: Student, prompt: string, tools: OpenAIFunctionTool[], fallback: Decision): Promise<Decision> {
    const signal = this.host.runSignal()
    signal.throwIfAborted()
    if (!s.persona || !this.client.config.resolve(s.id)) return fallback
    try {
      const answer = await this.client.complete(s.id, { messages: [
        { role: 'system', content: buildStudentSystemPrompt(s.persona) }, { role: 'user', content: prompt },
      ], tools }, signal)
      signal.throwIfAborted()
      const json = record(answer.json) ? answer.json : undefined
      const call = answer.calls[0] ?? { name: json?.name ?? json?.tool, args: json?.arguments ?? json?.args }
      if (typeof call.name === 'string' && tools.some(t => t.function.name === call.name) && record(call.args)) {
        return { name: call.name, args: call.args }
      }
    } catch { signal.throwIfAborted() }
    return fallback
  }

  private async encounter(pair: Pair, planned?: { openingLine: string; maxRounds: number }): Promise<EncounterOutcome> {
    const { a, b, locale, maxSlots } = pair
    const { day, tickInDay: tick } = this.host.meta
    const ids = { initiatorId: a.id, responderId: b.id }
    const hello = '刚好碰到你啦，最近怎么样？'
    const prompt = this.prompt(a, b, locale, tick)
    const offer: Decision = planned ? { name: 'start_chat', args: planned } :
      await this.decide(a, buildEncounterDecisionPrompt(prompt, maxSlots * 2), ENCOUNTER_TOOLS,
        prompt.relationship.affinity < -40 ? { name: 'pass_by', args: { reason: '今天还是各忙各的吧。' } } :
          { name: 'start_chat', args: { openingLine: hello, maxRounds: maxSlots * 2 } })
    this.host.runSignal().throwIfAborted()
    if (offer.name === 'pass_by') {
      this.store.setCooldown(a.id, b.id, day, tick + 2)
      return { ok: true, status: 'passed', message: `${a.name}这次没有搭话：${casual(offer.args.reason, '我先去忙自己的事吧。')}`, ...ids }
    }
    const opening = casual(offer.args.openingLine, hello)
    const replyPrompt = this.prompt(b, a, locale, tick)
    const answer = await this.decide(b, buildChatAcceptPrompt(replyPrompt, opening), CHAT_ACCEPT_TOOLS,
      replyPrompt.relationship.affinity < -30 ? { name: 'decline_chat', args: { reply: '我得先走了，下次再聊吧。' } }
        : { name: 'accept_chat', args: { reply: '挺巧的呀，我刚好有空。' } })
    this.host.runSignal().throwIfAborted()
    const reply = casual(answer.args.reply, answer.name === 'decline_chat' ? '我得先走了，下次再聊吧。' : '挺巧的呀，我刚好有空。')
    if (answer.name === 'decline_chat') {
      this.host.say(b, reply)
      this.store.setCooldown(a.id, b.id, day, tick + 4)
      for (const student of [a, b]) this.memory.recordEnvironment(student.id, { day, tick, locale, eventId: 'initiate_chat',
        summary: `${a.name}向${b.name}搭话，${b.name}说：“${reply}”`, details: ids })
      return { ok: true, status: 'declined', message: `${b.name}：${reply}`, ...ids }
    }
    const requested = typeof offer.args.maxRounds === 'number' && Number.isFinite(offer.args.maxRounds)
      ? Math.trunc(offer.args.maxRounds) : maxSlots * 2
    const maxRounds = Math.max(2, Math.min(maxSlots * 2, requested))
    const chat: ActiveChatSession = { id: randomUUID(), ...ids, locale, day, startTick: tick, maxRounds,
      maxSlots: Math.ceil(maxRounds / 2), roundsCompleted: 0, ended: false, appointmentIds: [], lines: [] }
    this.append(chat, a, opening, 0, tick)
    this.append(chat, b, reply, 0, tick)
    this.host.beginChat(chat)
    await this.prepareSlot(chat, tick)
    this.host.runSignal().throwIfAborted()
    this.playback(0)
    return { ok: true, status: 'started', message: `${a.name}和${b.name}聊起来了。`, ...ids, chatId: chat.id }
  }

  private append(chat: ActiveChatSession, s: Student, text: string, round: number, tick: number) {
    chat.lines.push({ speakerId: s.id, speakerName: s.name, text, round, tick })
  }

  private earliest(chat: ActiveChatSession, locale: string) {
    return chat.startTick + chat.maxSlots + 1 + Math.max(...[chat.initiatorId, chat.responderId].map(id =>
      this.travel(this.student(id), chat.locale, locale)))
  }

  private validActivityCall(eventId: string, person: Student, peerId: string, place: CampusLocale, tick: number,
    duration: number, args: Record<string, unknown>) {
    const call = campusEventRegistry.validateCall(eventId, {
      agentId: person.id, agentName: person.name, locale: place.id, tick, weather: this.host.weather(),
      hunger: person.hunger, energy: person.energy, nearbyAgentIds: [peerId],
      availablePropIds: place.props.map(p => p.id), travelSlots: (from, to) => this.distance(from, to),
    }, args)
    return call.ok && call.slots === duration
  }

  private validateInvitation(chat: ActiveChatSession, s: Student, peer: Student, args: Record<string, unknown>): Invitation | undefined {
    const { activityEventId, title, locale, startTick, durationSlots, pitch } = args
    const spokenPitch = casual(pitch, '')
    if (typeof activityEventId !== 'string' || typeof locale !== 'string' || typeof title !== 'string' || !title.trim()
      || !spokenPitch || typeof startTick !== 'number' || !Number.isInteger(startTick)
      || typeof durationSlots !== 'number' || !Number.isInteger(durationSlots) || durationSlots < 1
      || startTick < this.earliest(chat, locale) || startTick + durationSlots > TICKS_PER_DAY) return
    const event = campusEventRegistry.listPairActivities().find(e => e.id === activityEventId)
    const place = this.place(locale)
    if (!event || !place || event.scope.kind !== 'locales' || (event.scope.minParticipants ?? 1) > 2
      || (event.scope.maxParticipants ?? 2) < 2) return
    for (const [person, other] of [[s, peer], [peer, s]]) {
      const eventArgs = { ...(event.timing.kind === 'bounded' ? { slots: durationSlots } : {}), appointment_id: chat.id, partner_id: other.id }
      if (!this.validActivityCall(activityEventId, person, other.id, place, startTick, durationSlots, eventArgs)) return
      for (const locked of this.store.activeAppointmentsFor(person.id, chat.day)) {
        const finish = startTick + durationSlots, lockedEnd = locked.startTick + locked.durationSlots
        if (!(lockedEnd + this.distance(locked.locale, locale) <= startTick ||
          finish + this.distance(locale, locked.locale) <= locked.startTick)) return
      }
    }
    return { activityEventId, title: title.trim(), locale, startTick, durationSlots, pitch: spokenPitch }
  }

  private localInvitation(chat: ActiveChatSession, s: Student, peer: Student) {
    // Local students keep the rest of the day open after making a social plan.
    if (this.store.appointmentsForDay(chat.day).some(a => a.participantIds.includes(s.id) || a.participantIds.includes(peer.id))) return
    // Choose the closest legal venue and a locally executable activity from the live catalog.
    const places = [...this.host.topology.locales].sort((a, b) => this.distance(chat.locale, a.id) - this.distance(chat.locale, b.id))
    for (const place of places) {
      for (const event of campusEventRegistry.listPairActivities()) {
        const durationSlots = event.timing.kind === 'fixed' ? event.timing.slots :
          event.timing.kind === 'bounded' ? event.timing.minSlots : undefined
        const args = { activityEventId: event.id, title: event.name, locale: place.id,
          startTick: this.earliest(chat, place.id) + 2, durationSlots, pitch: `晚点要不要${event.name}？` }
        if (this.validateInvitation(chat, s, peer, args)) return { name: 'propose_appointment', args }
      }
    }
  }

  private async propose(chat: ActiveChatSession, s: Student, peer: Student, invitation: Invitation, round: number, tick: number) {
    const { pitch, title, startTick, durationSlots, locale, activityEventId } = invitation
    this.append(chat, s, pitch, round, tick)
    const prompt = this.prompt(peer, s, chat.locale, tick)
    const localAccept = prompt.relationship.affinity >= -10 && peer.energy >= 10
    const answer = await this.decide(peer, buildAppointmentResponsePrompt(prompt,
      title, this.place(locale)!.name, startTick, durationSlots, pitch), APPOINTMENT_RESPONSE_TOOLS,
      { name: 'respond_appointment', args: { accept: localAccept,
        reply: localAccept ? '好呀，那就说好啦，到时候见。' : '今天想自己歇一会儿，下次再约吧。' } })
    this.host.runSignal().throwIfAborted()
    const accepted = answer.args.accept === true
    this.append(chat, peer, casual(answer.args.reply, accepted ? '好呀，那就说好啦，到时候见。' : '今天可能抽不开身，下次吧。'), round, tick)
    if (!accepted) return
    const appointment: SocialAppointment = { id: randomUUID(), type: 'appointment', activityEventId, title, hostId: s.id,
      participantIds: [s.id, peer.id], invitedIds: [peer.id], acceptedIds: [s.id, peer.id], declinedIds: [], attendeeIds: [],
      day: chat.day, startTick, durationSlots, locale, graceSlots: 1, maxParticipants: 2, status: 'accepted', createdAt: new Date().toISOString() }
    this.host.addAppointment(appointment)
    this.store.saveAppointment(appointment)
    chat.appointmentIds.push(appointment.id)
  }

  private async prepareSlot(chat: ActiveChatSession, tick: number) {
    const a = this.student(chat.initiatorId), b = this.student(chat.responderId)
    const earliestStarts = Object.fromEntries(this.host.topology.locales.map(p => [p.id, this.earliest(chat, p.id)]))
    const through = Math.min(chat.maxRounds, chat.roundsCompleted + 2)
    while (chat.roundsCompleted < through && !chat.endReason) {
      const round = ++chat.roundsCompleted
      for (const [s, peer] of [[a, b], [b, a]]) {
        const prompt = buildChatTurnPrompt({ ...this.prompt(s, peer, chat.locale, tick), round, maxRounds: chat.maxRounds,
          lines: chat.lines, earliestStarts, appointments: this.store.activeAppointmentsFor(s.id, chat.day) })
        const defaultText = (s === a ? linesA : linesB)[(round - 1) % linesA.length]
        const invitation = round === 2 && s === a && !chat.appointmentIds.length
          ? this.localInvitation(chat, s, peer) : undefined
        const decision = await this.decide(s, prompt, CHAT_TURN_TOOLS, invitation ?? { name: 'reply_chat', args: { text: defaultText } })
        this.host.runSignal().throwIfAborted()
        if (decision.name === 'end_chat') {
          this.append(chat, s, casual(decision.args.closingLine, '那我先走啦，改天再聊。'), round, tick)
          chat.endReason = '道别'
          break
        }
        if (decision.name === 'propose_appointment') {
          const proposal = this.validateInvitation(chat, s, peer, decision.args)
          if (proposal) {
            await this.propose(chat, s, peer, proposal, round, tick)
            this.host.runSignal().throwIfAborted()
            break // The peer's immediate answer is their reply in this round.
          }
          this.append(chat, s, '这次时间好像凑不上，下次再约吧。', round, tick)
        } else this.append(chat, s, casual(decision.args.text ?? decision.args.reply, defaultText), round, tick)
      }
    }
    this.store.saveChat(chat)
  }

  async advanceChats(endTick: number) {
    for (const chat of this.store.activeChatsFor(this.host.meta.day)) {
      if (endTick <= (chat.lines.at(-1)?.tick ?? chat.startTick)) continue
      if (chat.endReason || chat.roundsCompleted >= chat.maxRounds || endTick >= TICKS_PER_DAY) {
        const a = this.student(chat.initiatorId), b = this.student(chat.responderId)
        const lines = chat.lines.map(line => `${line.speakerName}：${line.text}`)
        const agreement = chat.appointmentIds.flatMap(id => this.store.appointment(id)?.title ?? [])
        for (const [s, peer] of [[a, b], [b, a]]) {
          const summary = `在${this.place(chat.locale)?.name ?? chat.locale}和${peer.name}聊了${chat.roundsCompleted}轮`
            + (agreement.length ? `，还约好了${agreement.join('、')}。` : `，记得对方说：“${chat.lines.find(l => l.speakerId === peer.id && l.round > 0)?.text ?? chat.lines[1].text}”`)
          this.memory.recordDialogue(s.id, { day: chat.day, tick: chat.startTick, locale: chat.locale, peerIds: [peer.id], summary, lines }, chat.id)
          this.relationships.updateRelationship(s.id, peer.id, { day: chat.day, familiarityDelta: 2 }, 'social', chat.id)
        }
        this.store.setCooldown(a.id, b.id, chat.day, endTick + 8)
        chat.ended = true
        chat.endReason ??= '聊完了'
        this.host.endChat(chat)
        this.store.saveChat(chat)
        this.displayed.delete(chat.id)
      } else {
        await this.prepareSlot(chat, endTick)
        this.host.runSignal().throwIfAborted()
      }
    }
    this.playback(0)
  }

  playback(fraction: number) {
    const { day, tickInDay } = this.host.meta
    for (const { chatId, peerId, line } of this.store.playbackLines(day, tickInDay, fraction)) {
      const previous = this.displayed.get(chatId)
      if (previous?.round === line.round && previous.tick === line.tick && previous.speakerId === line.speakerId && previous.text === line.text) continue
      delete this.student(peerId).thought
      this.host.say(this.student(line.speakerId), line.text)
      this.displayed.set(chatId, line)
    }
  }

  private appointmentMemory(s: Student, a: SocialAppointment, tick: number, text: string) {
    this.memory.recordEnvironment(s.id, { day: a.day, tick, locale: a.locale, eventId: a.activityEventId,
      summary: text, details: { appointmentId: a.id, status: a.status, participantIds: a.participantIds } }, `${a.id}:${a.status}:${s.id}`)
  }

  cancelAppointment(id: string, reason: string) {
    const a = this.store.appointment(id)
    if (!a || a.status !== 'accepted' || a.day !== this.host.meta.day || a.startTick <= this.host.meta.tickInDay) return false
    this.withdraw(a, reason)
    return true
  }

  private withdraw(a: SocialAppointment, reason: string) {
    a.status = 'cancelled'
    a.cancelReason = reason
    this.store.saveAppointment(a)
    this.host.removeAppointment(a, reason)
    for (const id of a.participantIds) {
      this.appointmentMemory(this.student(id), a, this.host.meta.tickInDay, `“${a.title}”的约定取消了：${reason}`)
    }
  }

  /** A saved promise can outlive the local definition it was made against. */
  reconcileCatalog() {
    const activities = campusEventRegistry.listPairActivities()
    for (const a of this.store.appointmentsForDay(this.host.meta.day)) {
      if (a.type !== 'appointment' || (a.status !== 'accepted' && a.status !== 'active')) continue
      const event = activities.find(e => e.id === a.activityEventId)
      // Restore the agreement they made. Transient hunger, weather and availability may have changed since then.
      const valid = event?.scope.kind === 'locales' && matchesLocale(event.scope, a.locale) &&
        (event.scope.minParticipants ?? 1) <= 2 && (event.scope.maxParticipants ?? 2) >= 2 &&
        (event.timing.kind !== 'fixed' || event.timing.slots === a.durationSlots) &&
        (event.timing.kind !== 'bounded' || (event.timing.minSlots <= a.durationSlots && a.durationSlots <= event.timing.maxSlots)) &&
        a.participantIds.every(id => this.student(id).schedule.some(step => step.eventId === a.activityEventId && step.args.appointment_id === a.id))
      if (!valid) this.withdraw(a, '活动目录已更新，原约定的地点或时长已不可用')
    }
  }

  updateAppointments(tick: number) {
    const activated: SocialAppointment[] = []
    for (const a of this.store.appointmentsForDay(this.host.meta.day)) {
      if (a.type !== 'appointment' || tick < a.startTick || (a.status !== 'accepted' && a.status !== 'active')) continue
      const members = a.participantIds.map(id => this.student(id))
      const finish = a.startTick + a.durationSlots
      if (a.status === 'accepted') {
        if (tick <= a.startTick + a.graceSlots) {
          const arrived = members.filter(s => !s.destination && !s.chatPartnerId && s.locale === a.locale
            && s.schedule.some(step => step.eventId === a.activityEventId && step.args.appointment_id === a.id
              && step.startTick === a.startTick))
          for (const s of arrived) {
            if (!a.attendeeIds.includes(s.id)) a.attendeeIds.push(s.id)
            s.appointmentId = a.id
          }
          if (arrived.length === members.length) {
            a.status = 'active'
            activated.push(structuredClone(a))
            const event = campusEventRegistry.listPairActivities().find(e => e.id === a.activityEventId)
            for (const s of members) {
              s.verb = event?.visual.verb ?? '交谈'
              s.status = a.title
            }
          } else {
            for (const s of arrived) s.status = s.verb = `等待${members.find(p => p !== s)!.name}赴约`
          }
          this.store.saveAppointment(a)
        } else {
          this.miss(a, members, tick)
          continue
        }
        if (tick === TICKS_PER_DAY && a.status === 'accepted') {
          this.miss(a, members, tick)
          continue
        }
      }
      if (a.status !== 'active') continue
      if (tick < finish) {
        if ((tick - a.startTick) % 2 === 0) this.host.say(members[Math.floor((tick - a.startTick) / 2) % members.length],
          tick === a.startTick ? '你也到了，咱们一起吧。' : '有你一起，时间过得真快。')
        continue
      }
      a.status = 'completed'
      this.store.saveAppointment(a)
      for (const s of members) {
        const peer = members.find(p => p !== s)!
        delete s.appointmentId
        delete s.faceToward
        this.appointmentMemory(s, a, tick, `在${this.place(a.locale)?.name ?? a.locale}和${peer.name}赴约，一起完成了“${a.title}”。`)
        this.relationships.updateRelationship(s.id, peer.id, { day: a.day, familiarityDelta: 3 }, 'social', a.id)
      }
    }
    return activated
  }

  private miss(a: SocialAppointment, members: Student[], tick: number) {
    a.status = 'missed'
    a.missedByIds = a.participantIds.filter(id => !a.attendeeIds.includes(id))
    this.store.saveAppointment(a)
    const locale = this.place(a.locale)?.name ?? a.locale
    for (const s of members) {
      const peer = members.find(p => p !== s)!
      const attended = a.attendeeIds.includes(s.id)
      const text = attended ? `在${locale}等了${peer.name}，对方放鸽子没来。` : `错过了和${peer.name}在${locale}的约定。`
      this.appointmentMemory(s, a, tick, text)
      if (attended && a.missedByIds.includes(peer.id)) this.relationships.updateRelationship(s.id, peer.id,
        { day: a.day, affinityDelta: -10, memo: text }, 'social', a.id)
      delete s.appointmentId
      delete s.faceToward
    }
    this.host.removeAppointment(a, '约定已过等候时间')
  }
}
