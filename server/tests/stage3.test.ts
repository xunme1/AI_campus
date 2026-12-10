import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { campusEventRegistry, type OpenAIFunctionTool } from '../../src/events'
import { CampusSimulationEngine } from '../engine'
import { handleCampusRequest } from '../index'
import { planFallbackSegment } from '../mockPlanner'
import { ScheduleTools } from '../scheduleTools'
import type { SparsePlannerPort } from '../llm/planner'
import { buildPlanningPrompt, type PlanningInput } from '../llm/prompts'
import { ScheduleCursor, validateSparseSchedule } from '../validator'

const a = 'student_01'
const b = 'student_02'
const pair = [a, b]
const plaza = 'outdoor_plaza_01'
const library = 'indoor_library'
const classroom = 'indoor_teaching_building'
const dining = 'indoor_dining_hall'
const lake = 'outdoor_mirror_lake'
const meetingTick = 54
const opening = '你也刚下课吗，今天好巧呀。'
const greeting = '是啊，我刚把笔记收起来。'
const closing = '我先去交作业啦，回头见。'
const pitch = '待会一起去食堂尝尝新菜吧。'
const agreement = '好呀，咱们在食堂门口碰面。'
const proposal = { activityEventId: 'dine_together', title: '一起尝尝食堂新菜', locale: dining,
  startTick: 72, durationSlots: 2, pitch }

function stateDirectory(t: TestContext) {
  const dir = mkdtempSync(fileURLToPath(new URL('../../.test-social-', import.meta.url)))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  return dir
}

interface ToolCall { name: string; args: Record<string, unknown> }
interface Script {
  rounds?: number
  pass?: boolean
  decline?: boolean
  declineInvitation?: boolean
  turn?: (id: string, turn: number) => ToolCall | undefined
}
interface RequestLog {
  id: string
  url: string
  tools: string[]
  messages: { role: string; content: string }[]
  call?: ToolCall
}

/** Only the two conversation partners receive providers, each with its own endpoint and model. */
function providers(script: Script) {
  const requests: RequestLog[] = []
  const turns = new Map<string, number>()
  const fetchImpl: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body)) as { model: string; messages: RequestLog['messages']; tools?: OpenAIFunctionTool[] }
    const id = body.model
    const names = body.tools?.map(tool => tool.function.name) ?? []
    const record: RequestLog = { id, url: String(url), tools: names, messages: body.messages }
    requests.push(record)
    let call: ToolCall
    if (names.includes('start_chat')) {
      call = script.pass ? { name: 'pass_by', args: { reason: '我得先去赶下一节课。' } }
        : { name: 'start_chat', args: { openingLine: opening, maxRounds: script.rounds ?? 8 } }
    } else if (names.includes('accept_chat')) {
      call = script.decline ? { name: 'decline_chat', args: { reply: '我得先去还书，回头再聊！' } }
        : { name: 'accept_chat', args: { reply: greeting } }
    } else if (names.includes('reply_chat')) {
      const turn = (turns.get(id) ?? 0) + 1
      turns.set(id, turn)
      const text = id === a ? '第' + turn + '页的笔记还挺有意思。' : '第' + turn + '页我也折了一个角。'
      call = script.turn?.(id, turn) ?? { name: 'reply_chat', args: { text } }
    } else if (names.includes('respond_appointment')) {
      call = { name: 'respond_appointment', args: { accept: !script.declineInvitation,
        reply: script.declineInvitation ? '今天要交作业，下回再约吧。' : agreement } }
    } else {
      const dream = { dreamSummary: '好像又在和同学讨论课堂笔记。', fuzzyHighlights: ['笔记本里的折角', '聊得很投缘'],
        unresolvedWishes: [], relationshipUpdates: [{ peerId: id === a ? b : a, affinityDelta: 4, memo: '愿意和我分享笔记。' }] }
      return Response.json({ choices: [{ message: { content: JSON.stringify(dream) } }] })
    }
    record.call = call
    return Response.json({ choices: [{ message: { tool_calls: [{ id: 'turn_' + requests.length, type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.args) } }] } }] })
  }
  return { fetchImpl, requests }
}

interface Fixture {
  venue?: string
  attendClass?: boolean
  walkTo?: string | Record<string, string>
  script?: Script
  offline?: boolean
  stayUntilMidnight?: boolean
  rng?: () => number
  dir?: string
}

async function stepTo(engine: CampusSimulationEngine, tick: number) {
  assert.ok(tick >= engine.meta.tickInDay && tick < 144)
  while (engine.meta.tickInDay < tick) await engine.stepTick()
}

async function setup(t: TestContext, fixture: Fixture = {}) {
  const venue = fixture.venue ?? plaza
  const inputs: PlanningInput[] = []
  const network = providers(fixture.script ?? {})
  const planner: SparsePlannerPort = {
    async planWakeUp(input, execute) {
      const cursor = new ScheduleCursor(input)
      if (pair.includes(input.student.id)) {
        cursor.moveTo(venue)
        cursor.fillUntil(meetingTick, '提前到一会儿，翻翻笔记。')
        if (fixture.stayUntilMidnight) cursor.fillUntil(144, '留在这里等流星雨。')
        else if (fixture.walkTo) cursor.moveTo(typeof fixture.walkTo === 'string' ? fixture.walkTo : fixture.walkTo[input.student.id])
        else cursor.append(fixture.attendClass && input.student.id === a ? 'attend_class' : 'idle', { slots: 4 })
      } else cursor.append('sleep_in_dorm', { slots: 42 })
      const result = execute('plan_schedule_segment', { steps: cursor.steps })
      return { attempts: 1, errors: result.ok ? [] : [result.message] }
    },
    async planGap(input, execute) {
      inputs.push(input)
      // The kernel's normal local planner handles reserved walks and interrupted trips.
      const anchor = input.schedule.find(step => step.startTick >= input.currTick)
      if (anchor || input.interruptedTrip) return { attempts: 1, errors: [] }
      const cursor = new ScheduleCursor(input)
      cursor.append('idle', { slots: 4 })
      const result = execute('plan_schedule_segment', { steps: cursor.steps })
      return { attempts: 1, errors: result.ok ? [] : [result.message] }
    },
  }
  const options = { planner, rng: fixture.rng ?? (() => 1), env: {}, stateDir: fixture.dir ?? null,
    fetchImpl: network.fetchImpl, startTick: 48 }
  const engine = await CampusSimulationEngine.create(options)
  t.after(() => engine.dispose())
  if (!fixture.offline) {
    await engine.updateLlmConfig({ providers: pair.map(id => ({ id, name: id, model: id, baseUrl: 'http://' + id.replace('_', '-') + '.localhost/v1' })),
      studentProviders: { [a]: a, [b]: b } })
  }
  await stepTo(engine, meetingTick)
  return { engine, requests: network.requests, inputs, options }
}

function current(engine: CampusSimulationEngine, id: string) {
  const student = engine.students.find(student => student.id === id)!
  return student.schedule[student.activeStepIndex]
}

const turnToInvite = (id: string, turn: number) =>
  id === a && turn === 1 ? { name: 'propose_appointment', args: proposal } : undefined

test('a late chat handoff resumes the walk and commits a valid segment through midnight', async t => {
  const { engine } = await setup(t, { offline: true })
  const student = engine.students[4]
  const ctx = { student, day: 1, currTick: 138, currLocale: dining, weather: engine.weather, topology: engine.topology,
    interruptedTrip: { fromLocale: dining, targetLocale: classroom, totalSlots: 3, remainingSlots: 2, elapsedRatio: 1 / 3 } }
  const steps = planFallbackSegment(ctx, [])
  assert.equal(steps[0].eventId, 'resume_move')
  assert.equal(steps[0].slots, 2)
  assert.equal(steps.at(-1)?.endTick, 144)
  const result = new ScheduleTools(ctx, []).execute('plan_schedule_segment', { steps })
  assert.ok(result.ok, result.message)
})

test('class and sleep block both manual and automatic encounters; the same classroom opens at the bell', async t => {
  let chance = 1
  const { engine, requests } = await setup(t, { venue: classroom, attendClass: true, rng: () => chance })
  assert.equal(current(engine, a).eventId, 'attend_class')
  assert.equal(current(engine, b).eventId, 'idle')
  assert.equal(current(engine, 'student_03').eventId, 'sleep_in_dorm')
  assert.equal((await engine.triggerEncounter(a, b)).ok, false)
  assert.equal((await engine.triggerEncounter(b, 'student_03')).ok, false)
  chance = 0
  await stepTo(engine, meetingTick + 3)
  assert.equal(requests.length, 0)
  assert.equal(engine.getSocialState().activeChats.length, 0)
  await engine.stepTick()
  assert.equal(engine.getSocialState().activeChats.length, 1)
  assert.equal(engine.getSocialState().activeChats[0].locale, classroom)
})

test('a student can walk past or decline without disturbing either timetable', async t => {
  for (const decision of ['pass', 'decline'] as const) {
    await t.test(decision, async t => {
      const { engine, requests } = await setup(t, { script: { [decision]: true } })
      const before = engine.students.map(s => structuredClone(s.schedule))
      const outcome = await engine.triggerEncounter(a, b)
      assert.equal(outcome.status, decision === 'pass' ? 'passed' : 'declined')
      assert.deepEqual(engine.students.map(s => s.schedule), before)
      assert.equal(engine.getSocialState().activeChats.length, 0)
      if (decision === 'decline') {
        assert.match(engine.students[1].thought!.text, /还书/)
        assert.equal((await engine.triggerEncounter(b, a)).ok, false)
        assert.deepEqual(requests.map(r => r.id), [a, b])
      }
    })
  }
})

for (const [venue, budget] of [[plaza, 4], [library, 2]] as const) {
  test(venue + ' paces at most two full rounds per slot and applies its venue cap', async t => {
    const { engine, requests } = await setup(t, { venue })
    await engine.triggerEncounter(a, b)
    for (let slot = 0; slot < budget; slot++) {
      const [chat] = engine.getSocialState().activeChats
      assert.ok(chat)
      assert.equal(chat.maxSlots, budget)
      assert.equal(chat.maxRounds, budget * 2)
      assert.equal(chat.roundsCompleted, (slot + 1) * 2)
      for (const id of pair) {
        const actor = engine.snapshot().students.find(s => s.id === id)!
        const peer = engine.snapshot().students.find(s => s.id === (id === a ? b : a))!
        assert.equal(actor.verb, '交谈')
        assert.equal(actor.chatPartnerId, peer.id)
        assert.deepEqual(actor.faceToward, peer.position)
      }
      // Reading frames and status never advances a round.
      assert.equal(requests.filter(r => r.tools.includes('reply_chat')).length, 4 * (slot + 1))
      await engine.stepTick()
    }
    assert.equal(engine.meta.tickInDay, meetingTick + budget)
    assert.equal(engine.getSocialState().activeChats.length, 0)
    assert.equal((await engine.triggerEncounter(b, a)).ok, false)
    const cooldown = engine.getSocialState().cooldowns[[a, b].sort().join('::')]
    assert.equal(cooldown.untilTick, meetingTick + budget + 8)
    assert.ok(engine.students.every(s => !s.faceToward && !s.chatPartnerId))
    const memory = engine.getStudentMemory(a).dialogueMemories[0]
    assert.equal(memory.lines.length, 2 + budget * 4)
    assert.deepEqual(memory.lines, engine.getStudentMemory(b).dialogueMemories[0].lines)
  })
}

test('either partner may end any round, including round one, at ceil(rounds / 2) slots', async t => {
  for (let endRound = 1; endRound <= 8; endRound++) {
    await t.test('round ' + endRound, async t => {
      const endingSpeaker = endRound % 2 ? b : a
      const { engine } = await setup(t, { script: { turn: (id, round) => id === endingSpeaker && round === endRound
        ? { name: 'end_chat', args: { closingLine: closing } } : undefined } })
      await engine.triggerEncounter(a, b)
      const duration = Math.ceil(endRound / 2)
      for (let i = 0; i < duration; i++) {
        assert.equal(engine.getSocialState().activeChats.length, 1)
        await engine.stepTick()
      }
      assert.equal(engine.getSocialState().activeChats.length, 0)
      const lines = engine.getStudentMemory(a).dialogueMemories[0].lines
      assert.match(lines.at(-1)!, /我先去交作业啦，回头见/)
      assert.equal(lines.length, 2 + 2 * (endRound - 1) + (endingSpeaker === a ? 1 : 2))
    })
  }
})

test('two students pause on the road and each resumes exactly their remaining three slots', async t => {
  const { engine } = await setup(t, { venue: library, walkTo: lake, script: { rounds: 2 } })
  await engine.stepTick()
  assert.ok(engine.snapshot().students.slice(0, 2).every(s => s.locale === 'outdoor_road_01'))
  await engine.triggerEncounter(a, b)
  for (const student of engine.students.slice(0, 2)) {
    assert.deepEqual(student.interruptedTrip, { fromLocale: library, targetLocale: lake, totalSlots: 4, remainingSlots: 3, elapsedRatio: 0.25 })
  }
  await engine.stepTick()
  for (const id of pair) {
    assert.equal(current(engine, id).eventId, 'resume_move')
    assert.equal(current(engine, id).slots, 3)
    assert.equal(current(engine, id).args.target_locale, lake)
  }
  await stepTo(engine, meetingTick + 5)
  assert.ok(engine.students.slice(0, 2).every(s => s.locale === lake && !s.interruptedTrip))
})

test('bound providers alternate, both remember every spoken line, and affinity waits until the dream', async t => {
  const { engine, requests } = await setup(t, { script: { rounds: 4 } })
  const before = engine.getRelationships()
  await engine.triggerEncounter(a, b)
  await stepTo(engine, meetingTick + 2)
  assert.deepEqual(requests.map(r => r.id), [a, b, a, b, a, b, a, b, a, b])
  for (const request of requests) assert.equal(request.url, 'http://' + request.id.replace('_', '-') + '.localhost/v1/chat/completions')
  const spoken = requests.map(r => String(r.call?.args.openingLine ?? r.call?.args.reply ?? r.call?.args.text))
  for (const id of pair) {
    const peer = id === a ? b : a
    const memory = engine.getStudentMemory(id).dialogueMemories[0]
    assert.deepEqual(memory.peerIds, [peer])
    assert.equal(memory.locale, plaza)
    assert.ok(memory.summary)
    assert.deepEqual(memory.lines.map((line, i) => line.includes(spoken[i])), spoken.map(() => true))
    const relationship = engine.getRelationships()[id][peer]
    assert.equal(relationship.familiarity, before[id][peer].familiarity + 2)
    assert.equal(relationship.affinity, before[id][peer].affinity)
  }
  await engine.runNightlyDreams()
  for (const id of pair) {
    const dream = requests.find(r => r.id === id && !r.tools.length)
    assert.ok(dream?.messages.some(m => m.content.includes(opening) && m.content.includes(greeting)))
    const peer = id === a ? b : a
    const relation = engine.getRelationships()[id][peer]
    assert.equal(relation.affinity, before[id][peer].affinity + 4)
    assert.equal(relation.familiarity, before[id][peer].familiarity + 2)
    assert.equal(relation.memo, '愿意和我分享笔记。')
    assert.equal(engine.memory.archivedDay(id, 1)?.dialogueMemories.length, 1)
  }
})

test('face-to-face invitations reject the wrong locale, activity, duration, travel boundary, and midnight', async t => {
  const { engine } = await setup(t)
  const earliest = meetingTick + 4 + engine.topology.slots_10min[plaza][dining]
  const invalid = [
    { title: '错地点', locale: plaza }, { title: '未知活动', activityEventId: 'unknown_event' },
    { title: '单人活动', activityEventId: 'eat_at_canteen' }, { title: '错时长', durationSlots: 3 },
    { title: '还在路上', startTick: earliest - 1 }, { title: '少了提前量', startTick: earliest },
    { title: '超过午夜', startTick: 143 },
  ]
  for (const sample of invalid) {
    await t.test(sample.title, async t => {
      const { engine, requests } = await setup(t, { script: { turn: (id, round) =>
        id === a && round === 1 ? { name: 'propose_appointment', args: { ...proposal, ...sample } } : undefined } })
      await engine.triggerEncounter(a, b)
      await stepTo(engine, meetingTick + 4)
      assert.equal(engine.getSocialState().appointments.length, 0)
      assert.equal(requests.filter(r => r.tools.includes('respond_appointment')).length, 0)
      assert.ok(engine.students.every(s => !s.schedule.some(step => step.args.appointment_id)))
    })
  }
})

test('a live-registered activity appears in prompts, lands in two schedules, persists and completes in adjacent seats', async t => {
  const custom = 'pair_sketch_lunch'
  campusEventRegistry.register({ id: custom, name: '一起速写午餐', category: 'social', status: 'ready',
    scope: { kind: 'locales', locales: [dining], minParticipants: 2, maxParticipants: 2, props: ['dining_table'] },
    timing: { kind: 'bounded', minSlots: 2, maxSlots: 4 }, interruptible: true,
    description: '一起给食堂午餐画速写。', visual: { verb: '写作', propAnchor: 'dining_table', visualNotes: '在相邻桌上写写画画。' } })
  const dir = stateDirectory(t)
  const invite = { ...proposal, activityEventId: custom, durationSlots: 3 }
  const { engine, requests, inputs, options } = await setup(t, { dir, script: { rounds: 4, turn: (id, round) => {
    // B invites A; trying a second invitation at the same time must preserve the first.
    if ((id === b && round === 1) || (id === a && round === 3)) return { name: 'propose_appointment', args: invite }
  } } })
  const start = await handleCampusRequest(engine, new Request('http://localhost/api/social/encounter', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ initiatorId: a, responderId: b }),
  }))
  assert.equal(start.status, 200)
  assert.equal((await start.json()).ok, true)
  const api = await handleCampusRequest(engine, new Request('http://localhost/api/social'))
  assert.equal(api.status, 200)
  const summary = await api.json()
  assert.ok(summary.pairActivities.some((event: { id: string }) => event.id === custom))
  assert.equal(summary.activeChats.length, 1)
  assert.ok(requests.some(r => r.tools.includes('propose_appointment') && r.messages.some(m => m.content.includes(custom))))
  assert.deepEqual(requests.filter(r => r.tools.includes('respond_appointment')).map(r => r.id), [a])
  const [appt] = engine.getSocialState().appointments
  assert.equal(appt.activityEventId, custom)
  assert.equal(appt.title, invite.title)
  assert.equal(appt.hostId, b)
  assert.equal(appt.maxParticipants, 2)
  assert.equal(appt.graceSlots, 1)
  assert.equal(appt.status, 'accepted')
  assert.deepEqual([...appt.participantIds].sort(), pair)
  for (const id of pair) {
    const step = engine.getStudentMemory(id).todaySchedule.find(s => s.args.appointment_id === appt.id)
    assert.deepEqual(step?.args, { appointment_id: appt.id, partner_id: id === a ? b : a, slots: 3 })
    assert.equal(step.note, invite.title)
    assert.equal(step.startTick, invite.startTick)
    assert.equal(step.status, 'planned')
  }
  const persisted = JSON.parse(readFileSync(join(dir, 'social.json'), 'utf8'))
  assert.equal(persisted.appointments[0].id, appt.id)
  await stepTo(engine, meetingTick + 2)
  assert.equal(engine.getSocialState().appointments.length, 1)
  assert.equal(requests.filter(r => r.tools.includes('respond_appointment')).length, 1)
  for (const id of pair) {
    const memory = engine.getStudentMemory(id).dialogueMemories[0]
    assert.ok(memory.lines.some(line => line.includes(pitch)))
    assert.ok(memory.lines.some(line => line.includes(agreement)))
  }
  // Restore through the normal server initialization path with the accepted anchor still ahead.
  const resumed = await CampusSimulationEngine.create(options)
  t.after(() => resumed.dispose())
  const before = resumed.getRelationships()
  await stepTo(resumed, invite.startTick)
  assert.equal(resumed.getSocialState().appointments[0].status, 'active')
  assert.ok(inputs.some(input => {
    const prompt = buildPlanningPrompt(input)
    return prompt.includes('已约好的双人约定') && prompt.includes(invite.title)
  }))
  assert.ok(resumed.students.slice(0, 2).every(s => s.appointmentId === appt.id && current(resumed, s.id).eventId === custom))
  const seats = resumed.routes.locales.get(dining)!.props.filter(prop => prop.id.includes('dining_table'))
  const chosen = resumed.students.slice(0, 2).map(s => seats.find(seat => seat.id === s.seatPropId)!.position!)
  const distance = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1])
  const minimum = Math.min(...seats.flatMap((left, i) => seats.slice(i + 1).map(right => distance(left.position!, right.position!))))
  assert.ok(Math.abs(distance(chosen[0], chosen[1]) - minimum) < 1e-6)
  await stepTo(resumed, invite.startTick + invite.durationSlots)
  assert.equal(resumed.getSocialState().appointments[0].status, 'completed')
  for (const id of pair) {
    const peer = id === a ? b : a
    assert.equal(resumed.getRelationships()[id][peer].familiarity, before[id][peer].familiarity + 3)
    assert.ok(resumed.getStudentMemory(id).environmentMemories.some(m => m.summary.includes(invite.title)))
  }
})

test('cancelling an accepted future step removes the lock and records the reason on both sides', async t => {
  const { engine } = await setup(t, { script: { rounds: 2, turn: turnToInvite } })
  await engine.triggerEncounter(a, b)
  await engine.stepTick()
  const [appt] = engine.getSocialState().appointments
  assert.ok(appt)
  for (const id of pair) {
    assert.equal(current(engine, id).eventId, 'move_to')
    assert.equal(current(engine, id).approachForAppointmentId, appt.id)
    assert.equal(engine.students.find(s => s.id === id)!.destination, dining)
  }
  const reason = '老师临时约我讨论草图。'
  const result = await engine.applyScheduleTool(b, 'cancel_schedule_step', { startTick: appt.startTick, reason })
  assert.equal(result.ok, true, result.message)
  assert.equal(engine.getSocialState().appointments[0].status, 'cancelled')
  assert.equal(engine.getSocialState().appointments[0].cancelReason, reason)
  for (const student of engine.students.slice(0, 2)) {
    assert.ok(!student.schedule.some(step => step.args.appointment_id === appt.id))
    assert.ok(!student.schedule.some(step => step.approachForAppointmentId === appt.id))
    assert.equal(student.locale, plaza)
    assert.equal(student.destination, undefined)
    assert.equal(current(engine, student.id).eventId, 'idle')
    const memory = engine.getStudentMemory(student.id)
    assert.ok(!memory.todaySchedule.some(step => step.status === 'planned' && step.args.appointment_id === appt.id))
    assert.ok(memory.environmentMemories.some(m => m.summary.includes(reason)))
  }
  await stepTo(engine, appt.startTick + appt.durationSlots)
  assert.equal(engine.getSocialState().appointments[0].status, 'cancelled')
})

test('cancelling after departure preserves the real journey and a separately planned meal, and releases waiting', async t => {
  const { engine } = await setup(t, { script: { rounds: 2, turn: turnToInvite } })
  await engine.triggerEncounter(a, b)
  await stepTo(engine, meetingTick + 2)
  const [appointment] = engine.getSocialState().appointments
  const walk = current(engine, a)
  assert.equal(walk.approachForAppointmentId, appointment.id)
  assert.ok(walk.startTick < engine.meta.tickInDay && engine.meta.tickInDay < walk.endTick)
  // One student now has a reason of their own to eat lunch after arriving.
  const meal = { startTick: walk.endTick, endTick: walk.endTick + 2, slots: 2, locale: dining,
    eventId: 'eat_at_canteen', args: {}, note: '我得先吃点东西。' }
  assert.equal((await engine.applyScheduleTool(a, 'modify_schedule_step',
    { startTick: walk.endTick, step: meal, reason: '到食堂先吃午饭。' })).ok, true)
  const positions = engine.snapshot().students.slice(0, 2).map(s => s.position)
  assert.equal((await engine.applyScheduleTool(b, 'cancel_schedule_step',
    { startTick: appointment.startTick, reason: '今天先不约了。' })).ok, true)
  assert.deepEqual(engine.snapshot().students.slice(0, 2).map(s => s.position), positions)
  for (const id of pair) {
    assert.equal(current(engine, id).eventId, 'move_to')
    assert.equal(current(engine, id).approachForAppointmentId, undefined)
    assert.ok(!engine.students.find(s => s.id === id)!.schedule.some(step => step.approachForAppointmentId === appointment.id))
  }
  await stepTo(engine, meal.startTick)
  assert.deepEqual(current(engine, a), meal)
  assert.equal(current(engine, b).eventId, 'idle')
})

test('cancellation releases students already waiting nearby or resuming an approach from their door', async t => {
  for (const phase of ['waiting', 'resuming'] as const) {
    await t.test(phase, async t => {
      const { engine } = await setup(t, { script: { rounds: 2, turn: turnToInvite } })
      await engine.triggerEncounter(a, b)
      await engine.stepTick()
      const [appointment] = engine.getSocialState().appointments
      if (phase === 'waiting') {
        await stepTo(engine, current(engine, a).endTick)
        assert.equal(current(engine, a).eventId, 'idle')
        assert.equal(current(engine, a).approachForAppointmentId, appointment.id)
      } else {
        await engine.interruptAgent(a)
        assert.equal(current(engine, a).eventId, 'resume_move')
        assert.equal(engine.students[0].interruptedTrip?.elapsedRatio, 0)
      }
      assert.equal((await engine.applyScheduleTool(b, 'cancel_schedule_step',
        { startTick: appointment.startTick, reason: '临时得改个安排。' })).ok, true)
      for (const student of engine.students.slice(0, 2)) {
        assert.equal(student.interruptedTrip, undefined)
        assert.equal(student.destination, undefined)
        assert.equal(current(engine, student.id).startTick, engine.meta.tickInDay)
        assert.equal(current(engine, student.id).approachForAppointmentId, undefined)
        assert.equal(student.locale, phase === 'waiting' ? dining : plaza)
      }
    })
  }
})

test('cancelling from either concurrent planning draft cannot restore the partner’s obsolete approach', async t => {
  for (const cancelling of pair) {
    await t.test(cancelling, async t => {
      const { engine, options } = await setup(t, { script: { rounds: 2, turn: turnToInvite } })
      await engine.triggerEncounter(a, b)
      const [appointment] = engine.getSocialState().appointments
      const original = options.planner.planGap
      options.planner.planGap = async (input, execute) => {
        if (input.student.id === cancelling && input.currTick === meetingTick + 1) {
          assert.equal(execute('cancel_schedule_step', { startTick: appointment.startTick, reason: '下午要回去交作业。' }).ok, true)
        }
        return original(input, execute)
      }
      await engine.stepTick()
      assert.equal(engine.getSocialState().appointments[0].status, 'cancelled')
      for (const id of pair) {
        const s = engine.students.find(p => p.id === id)!
        assert.ok(!s.schedule.some(step => step.approachForAppointmentId === appointment.id || step.args.appointment_id === appointment.id))
        const action = current(engine, id)
        assert.ok(action.startTick <= engine.meta.tickInDay && engine.meta.tickInDay < action.endTick)
        assert.notEqual(s.destination, dining)
      }
      await engine.stepTick()
    })
  }
})

test('the attendee waits through the inclusive grace window; a no-show costs directional affinity once', async t => {
  const { engine, inputs } = await setup(t, { script: { rounds: 2, turn: turnToInvite } })
  await engine.triggerEncounter(a, b)
  const [appt] = engine.getSocialState().appointments
  await stepTo(engine, appt.startTick - 1)
  const [attendee, late] = engine.students
  assert.equal(attendee.locale, dining)
  // Fault injection: the second student is delayed at the plaza. Leave the accepted
  // appointment and its anchors untouched, so the actual scheduler settles the no-show.
  const node = engine.routes.nodes.get(engine.routes.locales.get(plaza)!.arrival_node)!
  late.locale = plaza
  late.position = [node.x, node.y]
  const before = engine.getRelationships()
  await stepTo(engine, appt.startTick)
  assert.equal(engine.getSocialState().appointments[0].status, 'accepted')
  assert.match(attendee.status + attendee.thought?.text, /等/)
  await engine.stepTick()
  assert.equal(engine.meta.tickInDay, appt.startTick + appt.graceSlots)
  assert.equal(engine.getSocialState().appointments[0].status, 'accepted')
  await engine.stepTick()
  const settled = engine.getSocialState().appointments[0]
  assert.equal(settled.status, 'missed')
  assert.deepEqual(settled.missedByIds, [b])
  assert.deepEqual(settled.attendeeIds, [a])
  assert.equal(engine.getRelationships()[a][b].affinity, before[a][b].affinity - 10)
  assert.equal(engine.getRelationships()[b][a].affinity, before[b][a].affinity)
  assert.ok(engine.getStudentMemory(a).environmentMemories.some(m => m.summary.includes(late.name) && /没来|放鸽子/.test(m.summary)))
  assert.ok(engine.getStudentMemory(b).environmentMemories.some(m => m.summary.includes(attendee.name) && m.summary.includes('错过')))
  assert.ok(!attendee.appointmentId)
  assert.ok(inputs.some(input => input.student.id === a && input.currTick === engine.meta.tickInDay))
  await engine.stepTick()
  assert.equal(engine.getRelationships()[a][b].affinity, before[a][b].affinity - 10)
})

test('late arrival starts the shared activity once per attendee and preserves its agreed end', async t => {
  const custom = 'pair_late_lunch'
  const starts: { id: string; tick: number }[] = []
  campusEventRegistry.register({ ...campusEventRegistry.get('dine_together')!, id: custom,
    handlers: { onStart: ctx => { starts.push({ id: ctx.agentId, tick: ctx.tick }) } } })
  const { engine } = await setup(t, { script: { rounds: 2, turn: (id, turn) =>
    id === a && turn === 1 ? { name: 'propose_appointment', args: { ...proposal, activityEventId: custom } } : undefined } })
  await engine.triggerEncounter(a, b)
  const [appt] = engine.getSocialState().appointments
  await stepTo(engine, appt.startTick - 1)
  const [attendee, late] = engine.students
  late.locale = plaza
  await engine.stepTick()
  assert.equal(engine.getSocialState().appointments[0].status, 'accepted')
  assert.equal(starts.length, 0)
  late.locale = dining
  await engine.stepTick()
  assert.equal(engine.meta.tickInDay, appt.startTick + 1)
  assert.equal(engine.getSocialState().appointments[0].status, 'active')
  assert.equal(attendee.appointmentId, appt.id)
  assert.equal(late.appointmentId, appt.id)
  const expected = pair.map(id => ({ id, tick: appt.startTick + 1 }))
  assert.deepEqual([...starts].sort((x, y) => x.id.localeCompare(y.id)), expected)
  await engine.stepTick()
  assert.equal(engine.getSocialState().appointments[0].status, 'completed')
  assert.equal(starts.length, 2)
})

test('a conversation at 23:50 spends its last slot before day one is archived', async t => {
  const { engine } = await setup(t, { stayUntilMidnight: true })
  await stepTo(engine, 143)
  assert.equal((await engine.triggerEncounter(a, b)).ok, true)
  const [chat] = engine.getSocialState().activeChats
  assert.equal(chat.maxSlots, 1)
  assert.equal(chat.maxRounds, 2)
  await engine.stepTick()
  assert.equal(engine.meta.day, 2)
  assert.equal(engine.meta.tickInDay, 0)
  assert.equal(engine.getSocialState().activeChats.length, 0)
  for (const id of pair) {
    const [dialogue] = engine.memory.archivedDay(id, 1)!.dialogueMemories
    assert.ok(dialogue.lines.some(line => line.includes(opening)))
    assert.equal(engine.getStudentMemory(id).dialogueMemories.length, 0)
  }
})

test('live viewing receives successive spoken lines during a stationary chat slot', async t => {
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  const { engine } = await setup(t, { script: { rounds: 4 } })
  let animate: (() => void) | undefined
  t.mock.method(globalThis, 'setInterval', (callback: () => void) => {
    animate = callback
    return setTimeout(() => {}, 2000).unref()
  })
  const seen = new Set<string>()
  t.after(engine.subscribe(message => {
    if (message.type !== 'frame' && message.type !== 'snapshot') return
    for (const student of message.frame.students) {
      if (student.chatPartnerId && student.thought) seen.add(student.id + ':' + student.thought.text)
    }
  }))
  await engine.triggerEncounter(a, b)
  const [{ lines }] = engine.getSocialState().activeChats
  await engine.play()
  assert.ok(animate)
  const start = now
  for (let frame = 0; frame < 40; frame++) {
    now = start + frame * 50
    animate()
  }
  await engine.pause()
  assert.equal(engine.meta.tickInDay, meetingTick)
  for (const line of lines.filter(line => line.round > 0)) {
    assert.ok(seen.has(line.speakerId + ':' + line.text), 'a live viewer missed ' + line.text)
  }
})

test('unconfigured students can complete a real conversation locally', async t => {
  const { engine, requests } = await setup(t, { offline: true })
  await engine.triggerEncounter(a, b)
  assert.equal(engine.getSocialState().activeChats.length, 1)
  for (let i = 0; i < 4 && engine.getSocialState().activeChats.length; i++) await engine.stepTick()
  assert.equal(requests.length, 0)
  assert.equal(engine.getSocialState().activeChats.length, 0)
  assert.ok(engine.getStudentMemory(a).dialogueMemories[0].lines.length >= 3)
  assert.deepEqual(engine.getStudentMemory(a).dialogueMemories[0].lines, engine.getStudentMemory(b).dialogueMemories[0].lines)
})

test('walkers on distant outdoor roads cannot trigger a remote chat', async t => {
  const { engine, requests } = await setup(t, { venue: library, walkTo: { [a]: lake, [b]: 'indoor_flower_cafe' } })
  await engine.stepTick()
  const [left, right] = engine.snapshot().students
  assert.equal(left.locale, 'outdoor_road_01')
  assert.equal(right.locale, left.locale)
  assert.ok(Math.hypot(left.position[0] - right.position[0], left.position[1] - right.position[1]) > 160)
  assert.equal((await engine.triggerEncounter(a, b)).ok, false)
  assert.equal(requests.length, 0)
  assert.equal(engine.getSocialState().activeChats.length, 0)
})

test('turning down an invitation records the spoken exchange without creating a future commitment', async t => {
  const { engine } = await setup(t, { script: { rounds: 2, turn: turnToInvite, declineInvitation: true } })
  await engine.triggerEncounter(a, b)
  await engine.stepTick()
  assert.equal(engine.getSocialState().appointments.length, 0)
  for (const id of pair) {
    const memory = engine.getStudentMemory(id)
    assert.ok(!memory.todaySchedule.some(s => s.args.appointment_id))
    assert.ok(memory.dialogueMemories[0].lines.some(line => line.includes(pitch)))
    assert.ok(memory.dialogueMemories[0].lines.some(line => line.includes('今天要交作业，下回再约吧。')))
  }
})

test('a recovered chat continues its next two rounds without replaying lines or daytime relationship gains', async t => {
  const { engine, options, requests } = await setup(t, { dir: stateDirectory(t), script: { rounds: 6 } })
  await engine.triggerEncounter(a, b)
  const before = engine.getSocialState().activeChats[0]
  const restored = await CampusSimulationEngine.create(options)
  t.after(() => restored.dispose())
  assert.deepEqual(restored.getSocialState().activeChats[0], before)
  assert.equal(requests.length, 6)
  await restored.stepTick()
  const next = restored.getSocialState().activeChats[0]
  assert.deepEqual(next.lines.slice(0, before.lines.length), before.lines)
  assert.deepEqual(next.lines.slice(before.lines.length).map(line => line.round), [3, 3, 4, 4])
  await stepTo(restored, meetingTick + 3)
  assert.equal(restored.getSocialState().activeChats.length, 0)
  assert.equal(restored.getStudentMemory(a).dialogueMemories.length, 1)
  assert.equal(restored.getRelationships()[a][b].familiarity, engine.getRelationships()[a][b].familiarity + 2)
})

test('ordinary schedule planning cannot forge an appointment or directly run a custom two-person event', async t => {
  const custom = 'pair_plaza_drawing'
  campusEventRegistry.register({ id: custom, name: '广场互画速写', category: 'social', status: 'ready',
    scope: { kind: 'locales', locales: [plaza] }, timing: { kind: 'fixed', slots: 2 }, interruptible: true,
    description: '面对面互相画速写。', visual: { verb: '写作', visualNotes: '两人相互观察写生。' } })
  const { engine } = await setup(t)
  const student = engine.students[0]
  const ctx = { currTick: meetingTick, day: 1, currLocale: plaza, student, topology: engine.topology, weather: engine.weather }
  for (const args of [{}, { appointment_id: 'invented', partner_id: b }]) {
    const result = validateSparseSchedule({ ...ctx, schedule: [{ startTick: meetingTick, endTick: meetingTick + 2,
      slots: 2, locale: plaza, eventId: custom, args }] })
    assert.equal(result.ok, false)
    assert.match(result.issues[0].message, /当面|约定|邀请/)
  }
  assert.equal(engine.getSocialState().appointments.length, 0)
})

test('a single-slot custom activity honors its full grace window at the scheduled end', async t => {
  const custom = 'pair_quick_lunch'
  campusEventRegistry.register({ id: custom, name: '课间一起吃点心', category: 'social', status: 'ready',
    scope: { kind: 'locales', locales: [dining], minParticipants: 2, maxParticipants: 2 }, timing: { kind: 'fixed', slots: 1 },
    interruptible: true, description: '课间一起去食堂吃点心。', visual: { verb: '吃饭', visualNotes: '同学们分享点心。' } })
  const brief = { ...proposal, activityEventId: custom, durationSlots: 1 }
  for (const arrives of [true, false]) {
    await t.test(arrives ? 'partner arrives on the last grace tick' : 'partner misses the full grace window', async t => {
      const { engine } = await setup(t, { script: { rounds: 2, turn: (id, turn) =>
        id === a && turn === 1 ? { name: 'propose_appointment', args: brief } : undefined } })
      await engine.triggerEncounter(a, b)
      await stepTo(engine, brief.startTick - 1)
      const late = engine.students[1]
      late.locale = plaza
      await engine.stepTick()
      assert.equal(engine.getSocialState().appointments[0].status, 'accepted')
      if (arrives) late.locale = dining
      await engine.stepTick()
      const [appointment] = engine.getSocialState().appointments
      assert.equal(appointment.status, arrives ? 'completed' : 'accepted')
      if (arrives) assert.deepEqual([...appointment.attendeeIds].sort(), pair)
      else {
        const attendee = engine.snapshot().students[0]
        assert.equal(attendee.appointmentId, appointment.id)
        assert.equal(current(engine, attendee.id).args.appointment_id, appointment.id)
        assert.equal(attendee.destination, undefined)
        assert.ok(attendee.status.includes(late.name) && attendee.status.includes('等'))
        await engine.stepTick()
        assert.equal(engine.getSocialState().appointments[0].status, 'missed')
        assert.deepEqual(engine.getSocialState().appointments[0].missedByIds, [b])
      }
    })
  }
})

test('restoring a changed activity duration releases both participants from their old reservation', async t => {
  for (const phase of ['accepted', 'active'] as const) {
    await t.test(phase, async t => {
      const custom = 'pair_revised_lunch_' + phase
      const event = { ...campusEventRegistry.get('dine_together')!, id: custom, timing: { kind: 'fixed' as const, slots: 2 } }
      campusEventRegistry.register(event)
      const { engine, options } = await setup(t, { dir: stateDirectory(t), script: { rounds: 2, turn: (id, turn) =>
        id === a && turn === 1 ? { name: 'propose_appointment', args: { ...proposal, activityEventId: custom } } : undefined } })
      await engine.triggerEncounter(a, b)
      await stepTo(engine, phase === 'accepted' ? proposal.startTick - 1 : proposal.startTick)
      const [original] = engine.getSocialState().appointments
      assert.equal(original.status, phase)
      engine.dispose()

      // Simulate the next server build loading an edited custom catalog from disk.
      event.timing.slots = 3
      const restored = await CampusSimulationEngine.create(options)
      t.after(() => restored.dispose())
      const [cancelled] = restored.getSocialState().appointments
      assert.equal(cancelled.status, 'cancelled')
      assert.ok(cancelled.cancelReason)
      for (const student of restored.students.slice(0, 2)) {
        assert.equal(student.appointmentId, undefined)
        assert.ok(!student.schedule.some(s => s.args.appointment_id === original.id))
        const memory = restored.getStudentMemory(student.id)
        assert.ok(memory.environmentMemories.some(m => m.summary.includes(cancelled.cancelReason!)))
        assert.ok(!memory.todaySchedule.some(s => ['planned', 'active'].includes(s.status) && s.args.appointment_id === original.id))
      }
      await stepTo(restored, proposal.startTick + 3)
      assert.equal(restored.meta.barrierStatus, 'ready')
      assert.equal(restored.getSocialState().appointments[0].status, 'cancelled')
    })
  }
})
