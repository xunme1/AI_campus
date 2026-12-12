import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import type { PlannerContext, ScheduleStep, WorldMeta } from '../../src/shared/simContracts'
import { CampusSimulationEngine } from '../engine'
import { OpenAiCompatibleClient } from '../llm/client'
import { LlmConfigStore } from '../llm/config'
import { LlmPlanner, type ExecuteScheduleTool, type SparsePlannerPort } from '../llm/planner'
import type { PlanningInput } from '../llm/prompts'
import { ScheduleTools } from '../scheduleTools'
import { ScheduleCursor, validateSparseSchedule } from '../validator'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const classroom = 'indoor_teaching_building'
const plaza = 'outdoor_plaza_01'
const dorm = 'home_01'
const firstId = 'student_01'
const context: PlannerContext = { currTick: 45, day: 1, topology, currLocale: dorm, weather: 'clear',
  student: { id: firstId, dorm, name: '林知遥', hunger: 20, energy: 80 } }

function idle(startTick: number, slots: number, locale = dorm): ScheduleStep {
  return { startTick, endTick: startTick + slots, slots, locale, eventId: 'idle', args: { slots } }
}

function segment(execute: ExecuteScheduleTool, steps: ScheduleStep[]) {
  const result = execute('plan_schedule_segment', { steps })
  assert.equal(result.ok, true, result.message)
  return { attempts: 1, errors: [] }
}

async function advanceTo(engine: CampusSimulationEngine, day: number, tick: number) {
  const count = (day - engine.meta.day) * 144 + tick - engine.meta.tickInDay
  assert.ok(count >= 0 && count < 289)
  for (let i = 0; i < count; i++) await engine.stepTick()
  assert.equal(engine.meta.day, day)
  assert.equal(engine.meta.tickInDay, tick)
}

test('sparse Dry-Run enforces travel, integer bounds and overlap while preserving open windows', () => {
  const accepts = (steps: ScheduleStep[]) => validateSparseSchedule({ ...context, schedule: steps }).ok
  const walk = (to: string, slots: number) => ({ ...idle(45, slots), eventId: 'move_to', args: { target_locale: to } })
  const cost = topology.slots_10min[dorm][classroom]
  const plazaCost = topology.slots_10min[dorm][plaza]
  assert.ok(accepts([idle(45, 1), idle(50, 2)]))
  assert.ok(accepts([walk(classroom, cost)]))
  assert.ok(accepts([walk(plaza, plazaCost)]))
  for (const invalid of [
    [idle(45, 4), idle(47, 1)], [idle(45, 1), idle(50, 2, classroom)], [idle(45, 1.5)], [idle(143, 2)], [idle(-1, 1)],
    [walk(plaza, plazaCost - 1)], [walk(classroom, cost + 1)],
  ]) assert.ok(!accepts(invalid))
  const anchor = idle(51, 1, classroom)
  const draft = new ScheduleTools(context, [anchor])
  const tooLate = draft.execute('plan_schedule_segment', { steps: [idle(45, 51 - cost + 1 - 45)] })
  assert.equal(tooLate.ok, false)
  assert.match(tooLate.message, /步行时间/)
  assert.deepEqual(draft.schedule, [anchor])
  const arrives = draft.execute('plan_schedule_segment', { steps: [idle(45, 51 - cost - 45)] })
  assert.equal(arrives.ok, true, arrives.message)
})

test('late gaps send students back to bed, sleep crosses midnight, and wake and gap decisions resume at individual times', async t => {
  const decisions: { kind: string; day: number; tick: number; id: string }[] = []
  const decide = (kind: string) => async (input: PlanningInput, execute: ExecuteScheduleTool) => {
    decisions.push({ kind, day: input.day, tick: input.currTick, id: input.student.id })
    const cursor = new ScheduleCursor(input)
    if (input.day === 1) {
      assert.ok(cursor.moveTo(plaza))
      cursor.fillUntil(135, '顺路看一眼广场。')
    } else cursor.append('idle', { slots: 1 })
    return segment(execute, cursor.steps)
  }
  const engine = await CampusSimulationEngine.create({ rng: () => 1, startTick: 132, stateDir: null, env: {},
    planner: { planWakeUp: decide('wake'), planGap: decide('gap') } })
  t.after(() => engine.dispose())
  const thinking: WorldMeta[] = []
  engine.subscribe(msg => {
    if (msg.type === 'snapshot' && msg.meta.barrierStatus === 'planning') thinking.push(structuredClone(msg.meta))
  })
  await advanceTo(engine, 1, 143)
  assert.ok(engine.students.every(s => s.locale === s.dorm && s.schedule[s.activeStepIndex].eventId === 'sleep_in_dorm'))
  await engine.stepTick()
  assert.equal(engine.meta.day, 2)
  assert.equal(engine.meta.tickInDay, 0)
  assert.ok(engine.students.every(s => s.schedule[0].endTick === s.persona!.wakeTick && s.schedule[0].eventId === 'sleep_in_dorm'))
  assert.ok(decisions.every(d => d.day === 1))
  assert.ok(thinking.some(meta => meta.barrierSummary.includes('梦') && meta.thinkingAgentIds?.length === 6))
  assert.ok(engine.students.every(s => engine.getStudentMemory(s.id).dreamSummaries.filter(d => d.nightOfDay === 1).length === 1))
  await advanceTo(engine, 2, 46)
  for (const student of engine.students) {
    const wake = student.persona!.wakeTick
    const calls = decisions.filter(d => d.id === student.id && d.day === 2)
    assert.deepEqual(calls[0], { kind: 'wake', day: 2, tick: wake, id: student.id })
    assert.equal(calls[1].kind, 'gap')
    assert.equal(calls[1].tick, wake + 1)
    assert.ok(student.schedule.at(-1)!.endTick < 144)
  }
  const firstWake = engine.students.filter(s => s.persona!.wakeTick === 42)
  assert.ok(thinking.some(meta => meta.day === 2 && meta.tickInDay === 42 &&
    firstWake.every(s => meta.thinkingAgentIds?.includes(s.id) && meta.barrierSummary.includes(s.name))))
  assert.equal(engine.meta.barrierStatus, 'ready')
})

test('atomic live edits reject active/past steps, preserve cancelled reasons and keep an edited future class reachable', async t => {
  const course = { ...idle(55, 2, classroom), eventId: 'attend_class' }
  const planWakeUp: SparsePlannerPort['planWakeUp'] = async (input, execute) => {
    const cursor = new ScheduleCursor(input)
    cursor.append('sleep_in_dorm', { slots: 2 })
    cursor.append('idle', { slots: 2 })
    cursor.append('idle', { slots: 2 })
    return segment(execute, cursor.steps)
  }
  let blocked: ReturnType<ExecuteScheduleTool> | undefined
  const planGap: SparsePlannerPort['planGap'] = async (input, execute) => {
    const cursor = new ScheduleCursor(input)
    if (input.student.id === firstId && input.currTick === 47) {
      const cost = input.topology.slots_10min[input.currLocale][course.locale]
      cursor.fillUntil(course.startTick - cost + 1)
      blocked = execute('plan_schedule_segment', { steps: cursor.steps })
      return { attempts: 1, errors: blocked.ok ? [] : [blocked.message] }
    }
    cursor.append('idle', { slots: 2 })
    return segment(execute, cursor.steps)
  }
  const engine = await CampusSimulationEngine.create({ planner: { planWakeUp, planGap }, startTick: 45, stateDir: null, env: {} })
  t.after(() => engine.dispose())
  const apply = (name: string, args: unknown) => engine.applyScheduleTool(firstId, name, args)
  const original = structuredClone(engine.students[0].schedule)
  for (const name of ['modify_schedule_step', 'cancel_schedule_step']) {
    const rejected = await apply(name, { startTick: 45, reason: '起床', step: idle(45, 1) })
    assert.equal(rejected.ok, false)
    assert.match(rejected.message, /执行/)
  }
  const overlaps = await apply('modify_schedule_step', { startTick: 49, step: idle(48, 3), reason: '换个时间' })
  assert.equal(overlaps.ok, false)
  assert.deepEqual(engine.students[0].schedule, original)
  assert.ok((await apply('modify_schedule_step', { startTick: 49, step: course, reason: '想去补课' })).ok)
  assert.ok((await apply('cancel_schedule_step', { startTick: 47, reason: '改天再休息' })).ok)
  const saved = engine.getStudentMemory(firstId)
  assert.ok(saved.todaySchedule.some(s => s.startTick === 47 && s.status === 'cancelled' && s.reason === '改天再休息'))
  await advanceTo(engine, 1, 47)
  assert.ok(blocked && !blocked.ok)
  assert.match(blocked.message, /步行时间/)
  const past = await apply('cancel_schedule_step', { startTick: 45, reason: '改主意了' })
  assert.equal(past.ok, false)
  await advanceTo(engine, 1, course.startTick)
  const student = engine.students[0]
  assert.equal(student.locale, classroom)
  assert.deepEqual(student.schedule[student.activeStepIndex], course)
  assert.ok(student.actionHistory.some(h => h.eventId === 'move_to'))
})

test('a plaza poster reaches another student verbatim, and course memories distinguish actual attendance from skipping', async t => {
  const title = '桥洞下的速写小聚'
  const content = '今天五点在广场集合，带一支铅笔和两张纸。'
  const plan: SparsePlannerPort['planWakeUp'] = async (input, execute) => {
    const cursor = new ScheduleCursor(input)
    const shared = input.world.timetable.find(c => c.targetStudentIds.length === 6)!
    if (input.currTick === 47 && input.student.id === firstId) {
      cursor.moveTo(plaza)
      cursor.append('post_campus_bulletin', { title, content })
      cursor.moveTo(classroom)
      cursor.fillUntil(shared.startTick)
      cursor.append('attend_class', { slots: shared.endTick - shared.startTick })
    } else if (input.currTick === 47 && input.student.id === 'student_02') {
      cursor.moveTo(plaza)
      cursor.fillUntil(52)
      cursor.append('read_bulletin_board', {})
      cursor.fillUntil(shared.endTick, '昨天熬夜了，歇一会儿。')
    } else cursor.append('idle', { slots: 3 })
    return segment(execute, cursor.steps)
  }
  const engine = await CampusSimulationEngine.create({ rng: () => 1, planner: { planWakeUp: plan, planGap: plan }, startTick: 47, stateDir: null, env: {} })
  t.after(() => engine.dispose())
  const course = engine.getWorldState().timetable.find(c => c.targetStudentIds.length === 6)!
  await advanceTo(engine, 1, course.endTick)
  const post = engine.getWorldState().bulletinBoards.plaza_bulletin_board.find(p => p.title === title)
  assert.equal(post?.authorName, engine.students[0].name)
  assert.equal(post?.content, content)
  const author = engine.getStudentMemory(firstId).environmentMemories
  const reader = engine.getStudentMemory('student_02').environmentMemories
  assert.ok(author.some(m => m.eventId === 'post_campus_bulletin' && m.summary.includes(title)))
  assert.ok(reader.some(m => m.eventId === 'read_bulletin_board' && m.summary.includes(title) && m.summary.includes(content)))
  assert.ok(author.some(m => m.eventId === 'attend_class' && m.summary.includes(course.courseName) && m.summary.includes(course.topic)))
  assert.ok(author.some(m => m.eventId === 'class_attendance' && m.details.status === 'attended'))
  assert.ok(reader.some(m => m.eventId === 'class_attendance' && m.details.status === 'skipped'))
  assert.ok(!reader.some(m => m.eventId === 'attend_class'))
})

test('three invalid model calls return exact Chinese corrections before a local segment advances the shared clock', async t => {
  const config = new LlmConfigStore({ stateDir: null, env: {} })
  config.replace({ providers: [{ id: 'local', name: '测试模型', model: 'mock', baseUrl: 'http://localhost:11434/v1' }],
    studentProviders: { [firstId]: 'local' } })
  const requests: { messages: { role: string; content: string; tool_call_id?: string }[] }[] = []
  const client = new OpenAiCompatibleClient(config, { fetchImpl: async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)))
    return Response.json({ choices: [{ message: { tool_calls: [{ id: 'bad-' + requests.length, type: 'function',
      function: { name: 'plan_schedule_segment', arguments: JSON.stringify({ steps: [idle(12, 2)] }) } }] } }] })
  } })
  const engine = await CampusSimulationEngine.create({ startTick: 45, stateDir: null, env: {}, planner: new LlmPlanner(client) })
  t.after(() => engine.dispose())
  assert.equal(requests.length, 3)
  const student = engine.students[0]
  assert.equal(student.validationAttempts, 3)
  for (const [i, request] of requests.slice(1).entries()) {
    const response = request.messages.at(-1)!
    assert.equal(response.role, 'tool')
    assert.equal(response.tool_call_id, 'bad-' + (i + 1))
    assert.equal(response.content, student.lastValidationErrors[i].message)
    assert.match(response.content, /第 45 帧/)
  }
  assert.equal(student.schedule[student.activeStepIndex].startTick, 45)
  assert.equal(engine.meta.barrierStatus, 'ready')
  await engine.stepTick()
  assert.equal(engine.meta.tickInDay, 46)
})
