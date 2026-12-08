import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import { campusEventRegistry } from '../../src/events'
import {
  SLOT_MINUTES, TICKS_PER_DAY, type InterruptedTrip, type PlannerContext, type PlannerPort,
  type ScheduleStep, type StudentKernelSnapshot, type ValidationIssue,
} from '../../src/shared/simContracts'
import { CampusSimulationEngine } from '../engine'
import { MockPlanner } from '../mockPlanner'
import { repairSchedule, validateSchedule } from '../validator'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const dorm = 'home_01'
const hall = 'indoor_dining_hall'
const ctx: PlannerContext = {
  day: 1, currTick: 138, currLocale: dorm, topology, weather: 'clear',
  student: { id: 'student_01', name: '林知遥', dorm, hunger: 20, energy: 65 },
}

function step(startTick: number, slots: number, locale = dorm, eventId = 'idle', args: ScheduleStep['args'] = { slots }): ScheduleStep {
  return { startTick, endTick: startTick + slots, slots, locale, eventId, args }
}

function assertValid(context: PlannerContext, schedule: ScheduleStep[]) {
  const result = validateSchedule({ ...context, schedule })
  assert.equal(result.ok, true, JSON.stringify(result.issues))
  assert.deepEqual(result.issues, [])
}

test('catalog timings and every move cost use the shared ten-minute clock', () => {
  assert.equal(SLOT_MINUTES * TICKS_PER_DAY, 24 * 60)
  for (const [id, minSlots, maxSlots] of [
    ['sleep_in_dorm', 2, 54], ['study_in_library', 2, 12], ['drink_at_cafe', 1, 4],
    ['jog_at_sports_field', 2, 6], ['idle', 1, 6], ['initiate_chat', 1, 3],
  ] as const) {
    assert.deepEqual(campusEventRegistry.get(id)?.timing, { kind: 'bounded', minSlots, maxSlots })
  }
  for (const [id, slots] of [['eat_at_canteen', 2], ['post_campus_bulletin', 1], ['propose_social_event', 1]] as const) {
    assert.deepEqual(campusEventRegistry.get(id)?.timing, { kind: 'fixed', slots })
  }
  for (const from of topology.locales) {
    for (const to of topology.locales.filter(to => to.id !== from.id)) {
      const cost = topology.slots_10min[from.id][to.id]
      const start = TICKS_PER_DAY - cost
      assertValid({ ...ctx, currTick: start, currLocale: from.id }, [
        step(start, cost, from.id, 'move_to', { target_locale: to.id }),
      ])
    }
  }
})

test('dry-run reports the offending step and a Chinese correction', async t => {
  const travel = topology.slots_10min[dorm][hall]
  const cases: [string, ScheduleStep[], string, number][] = [
    ['gap', [step(139, 5)], 'time_gap', 0],
    ['overlap', [step(138, 3), step(140, 4)], 'time_overlap', 1],
    ['short day', [step(138, 5)], 'day_boundary', 0],
    ['overlong day', [step(138, 6), step(144, 1)], 'day_boundary', 1],
    ['teleport', [step(138, 6, hall)], 'locale_mismatch', 0],
    ['wrong move cost', [step(138, travel - 1, dorm, 'move_to', { target_locale: hall })], 'slot_mismatch', 0],
    ['wrong room', [step(138, 2, dorm, 'eat_at_canteen', {})], 'invalid_event', 0],
    ['unbounded idle', [step(138, 7)], 'invalid_event', 0],
    ['inconsistent end', [{ ...step(138, 6), endTick: 143 }], 'invalid_ticks', 0],
    ['fractional duration', [step(138, 2.5)], '', 0],
    ['missing destination', [step(138, 1, dorm, 'move_to', {})], '', 0],
    ['unknown destination', [step(138, 2, dorm, 'move_to', { target_locale: 'nowhere' })], '', 0],
    ['unrecorded journey', [step(138, 2, dorm, 'resume_move', { target_locale: hall, remaining_slots: 2 })], 'invalid_trip', 0],
  ]
  for (const [label, schedule, code, index] of cases) {
    await t.test(label, () => {
      const result = validateSchedule({ ...ctx, schedule })
      assert.equal(result.ok, false)
      const issue = result.issues.find(i => (!code || i.code === code) && (code === 'day_boundary' || i.stepIndex === index))
      assert.ok(issue, JSON.stringify(result.issues))
      assert.match(issue.message, /[\u3400-\u9fff]/)
    })
  }
  const interruptedTrip: InterruptedTrip = {
    fromLocale: dorm, targetLocale: hall, totalSlots: travel, remainingSlots: 2, elapsedRatio: 1 - 2 / travel,
  }
  for (const args of [{ target_locale: hall, remaining_slots: 3 }, { target_locale: dorm, remaining_slots: 2 }]) {
    const result = validateSchedule({ ...ctx, interruptedTrip, schedule: [step(138, 2, dorm, 'resume_move', args)] })
    assert.ok(result.issues.some(i => i.code === 'invalid_trip' && i.stepIndex === 0))
  }
  assertValid({ ...ctx, interruptedTrip }, [
    step(138, 2, dorm, 'resume_move', { target_locale: hall, remaining_slots: 2 }), step(140, 4, hall),
  ])
})

test('repair inserts a missing walk, preserves the intended visit, clamps a duration and fills the day', () => {
  const library = 'indoor_library'
  const start = { ...ctx, currTick: 102 }
  const schedule = [step(105, 40, library, 'study_in_library', { slots: 40, topic: '城市设计' })]
  const repaired = repairSchedule({ ...start, schedule })
  assertValid(start, repaired)
  assert.deepEqual(repaired, repairSchedule({ ...start, schedule }))
  assert.equal(repaired[0].eventId, 'move_to')
  assert.equal(repaired[0].slots, topology.slots_10min[dorm][library])
  const study = repaired.find(s => s.eventId === 'study_in_library')
  assert.equal(study?.slots, 12)
  assert.equal(study?.args.topic, '城市设计')
  assert.equal(repaired.at(-1)?.endTick, TICKS_PER_DAY)
  const bedtime = repairSchedule({ ...ctx, schedule: [] })
  assertValid(ctx, bedtime)
  assert.equal(bedtime[0].eventId, 'sleep_in_dorm')
})

test('all six agents receive exact rejection feedback twice and succeed on their third plan', async () => {
  const mock = new MockPlanner({ invalidAttempts: 2 })
  const feedback = new Map<string, (ValidationIssue[] | undefined)[]>()
  const planner: PlannerPort = {
    planDay(context, errors) {
      const calls = feedback.get(context.student.id) ?? []
      calls.push(errors && structuredClone(errors))
      feedback.set(context.student.id, calls)
      return mock.planDay(context, errors)
    },
    replanRemaining: mock.replanRemaining.bind(mock),
  }
  const engine = await CampusSimulationEngine.create({ startTick: 0, planner })
  assert.equal(engine.meta.barrierStatus, 'ready')
  assert.equal(engine.meta.tickInDay, 0)
  assert.equal(feedback.size, 6)
  for (const student of engine.students) {
    const calls = feedback.get(student.id)!
    assert.equal(calls.length, 3)
    assert.ok(!calls[0]?.length)
    for (const errors of calls.slice(1)) {
      assert.ok(errors?.some(i => i.stepIndex === 0 && i.code === 'time_gap' && /[\u3400-\u9fff]/.test(i.message)))
    }
    assert.equal(student.validationAttempts, 3)
    assertValid({ ...ctx, currTick: 0, currLocale: student.dorm, student }, student.schedule)
  }
})

test('permanently invalid and throwing planners both fall back without stalling the clock', async () => {
  const throws = () => { throw new Error('测试规划器异常') }
  for (const planner of [new MockPlanner({ invalidAttempts: Infinity }), { planDay: throws, replanRemaining: throws }]) {
    const engine = await CampusSimulationEngine.create({ planner })
    assert.equal(engine.meta.tickInDay, 45)
    for (const student of engine.students) {
      assert.ok(student.validationAttempts >= 3)
      assert.ok(student.lastValidationErrors.length)
      assertValid({ ...ctx, currTick: 45, currLocale: student.dorm, student }, student.schedule)
    }
    await engine.stepTick()
    assert.equal(engine.meta.tickInDay, 46)
    assert.equal(engine.meta.barrierStatus, 'ready')
  }
})

test('a walk interruption resumes the original route, charges only its remaining slots, and finishes the day', async () => {
  const mock = new MockPlanner()
  let observed: InterruptedTrip | undefined
  const engine = await CampusSimulationEngine.create({
    planner: {
      planDay: mock.planDay.bind(mock),
      replanRemaining(context, errors) {
        observed = structuredClone(context.interruptedTrip)
        return mock.replanRemaining(context, errors)
      },
    },
  })
  const student = () => engine.students[0]
  const active = () => student().schedule[student().activeStepIndex]
  while (active().eventId !== 'move_to' || active().slots < 2) {
    assert.equal(engine.meta.day, 1, 'expected a multi-slot walk on day one')
    await engine.stepTick()
  }
  const walk = structuredClone(active())
  await engine.stepTick()
  const stoppedAt = engine.meta.tickInDay
  await engine.interruptAgent(student().id, '途中遇到同学')
  const expected = {
    fromLocale: walk.locale, targetLocale: walk.args.target_locale as string,
    totalSlots: walk.slots, remainingSlots: walk.slots - 1, elapsedRatio: 1 / walk.slots,
  }
  assert.ok(observed)
  assert.ok(Math.abs(observed.elapsedRatio - expected.elapsedRatio) < 1e-10)
  assert.deepEqual({ ...observed, elapsedRatio: expected.elapsedRatio }, expected)
  assert.equal(engine.meta.tickInDay, stoppedAt)
  assert.equal(active().eventId, 'resume_move')
  assert.equal(active().slots, expected.remainingSlots)
  assert.equal(active().args.target_locale, expected.targetLocale)
  assert.ok(student().actionHistory.some(h => h.text.includes('途中遇到同学')))
  assertValid({ ...ctx, currTick: stoppedAt, currLocale: walk.locale, student: student(), interruptedTrip: observed }, student().schedule)
  for (let i = 0; i < expected.remainingSlots; i++) await engine.stepTick()
  assert.equal(student().locale, expected.targetLocale)
  assert.equal(student().interruptedTrip, undefined)
  assert.ok(student().actionHistory.some(h => h.eventId === 'resume_move'))
  while (engine.meta.day === 1) await engine.stepTick()
  assert.equal(engine.meta.tickInDay, 0)
  assert.equal(engine.meta.barrierStatus, 'ready')
})

function checkDay(student: StudentKernelSnapshot, day: number) {
  assertValid({ ...ctx, student, day, currTick: 0, currLocale: student.locale }, student.schedule)
  assert.equal(student.validationAttempts, 1)
  assert.deepEqual(student.lastValidationErrors, [])
  const sleeps = student.schedule.filter(s => s.eventId === 'sleep_in_dorm')
  assert.equal(sleeps[0].startTick, 0)
  assert.equal(sleeps.at(-1)?.endTick, 144)
  assert.ok(sleeps.every(s => s.locale === student.dorm))
  const meals = student.schedule.filter(s => s.eventId === 'eat_at_canteen')
  assert.equal(meals.length, 3)
  for (const [index, [first, last]] of [[36, 60], [64, 86], [99, 122]].entries()) {
    assert.ok(meals[index].startTick >= first && meals[index].startTick <= last,
      `${student.name} on day ${day}, meal ${index + 1} starts at ${meals[index].startTick}`)
  }
  for (const event of ['study_in_library', 'drink_at_cafe', 'jog_at_sports_field']) {
    assert.ok(student.schedule.some(s => s.eventId === event), `${student.name} lacks ${event}`)
  }
}

test('288 deterministic ticks across two full days, all six students', async () => {
  const engine = await CampusSimulationEngine.create({ startTick: 0 })
  const replay = await CampusSimulationEngine.create({ startTick: 0 })
  assert.deepEqual(engine.students.map(s => s.name), ['林知遥', '陈子谦', '沈若宁', '周明远', '许清禾', '陆嘉树'])
  for (let day = 1; day <= 2; day++) {
    assert.equal(engine.meta.day, day)
    assert.equal(engine.meta.tickInDay, 0)
    assert.ok(new Set(engine.students.map(s => JSON.stringify(s.schedule.map(v => [v.eventId, v.startTick])))).size > 1)
    const visited = new Map(engine.students.map(s => [s.id, new Set([s.locale])]))
    for (const s of engine.students) checkDay(s, day)
    for (let tick = 0; tick < TICKS_PER_DAY; tick++) {
      assert.equal(engine.meta.tickInDay, tick)
      assert.equal(engine.meta.barrierStatus, 'ready')
      for (const s of engine.students) {
        const action = s.schedule[s.activeStepIndex]
        assert.ok(action.startTick <= tick && tick < action.endTick)
        assert.equal(s.verb, campusEventRegistry.get(action.eventId)?.visual.verb)
        visited.get(s.id)!.add(s.locale)
      }
      await Promise.all([engine.stepTick(), replay.stepTick()])
      for (const s of engine.students) {
        assert.ok(s.hunger >= 0 && s.hunger <= 100)
        assert.ok(s.energy >= 0 && s.energy <= 100)
      }
    }
    for (const s of engine.students) {
      assert.ok(s.actionHistory.some(entry => entry.day === day && entry.text && entry.eventId === 'eat_at_canteen'))
      assert.ok(visited.get(s.id)!.size >= 5)
    }
    assert.deepEqual(engine.students, replay.students)
  }
  assert.equal(engine.meta.day, 3)
  assert.equal(engine.meta.tickInDay, 0)
  for (const s of engine.students) checkDay(s, 3)
})

test('one pending student holds the midnight barrier and a concurrent step until all plans validate', async () => {
  const mock = new MockPlanner()
  let entered!: () => void
  let release!: () => void
  const waiting = new Promise<void>(resolve => { entered = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const engine = await CampusSimulationEngine.create({
    startTick: 143,
    planner: {
      async planDay(context, errors) {
        if (context.day === 2 && context.student.id === 'student_06') {
          entered()
          await gate
        }
        return mock.planDay(context, errors)
      },
      replanRemaining: mock.replanRemaining.bind(mock),
    },
  })
  const midnight = engine.stepTick()
  const next = engine.stepTick()
  try {
    await waiting
    assert.equal(engine.meta.day, 1)
    assert.equal(engine.meta.tickInDay, 143)
    assert.equal(engine.meta.barrierStatus, 'planning')
    for (const student of engine.snapshot().students) {
      assert.equal(student.schedule[student.activeStepIndex]?.startTick, 143)
    }
  } finally {
    release()
    await Promise.all([midnight, next])
  }
  assert.equal(engine.meta.day, 2)
  assert.equal(engine.meta.tickInDay, 1)
  assert.equal(engine.meta.barrierStatus, 'ready')
})

test('needs and bubbles follow the registry, with meal effects applied once at completion', async () => {
  const engine = await CampusSimulationEngine.create({ startTick: 45 })
  const student = () => engine.students[0]
  const active = () => student().schedule[student().activeStepIndex]
  let meals = 0
  const bounded = (n: number) => Math.max(0, Math.min(100, n))
  while (!meals && engine.meta.tickInDay < 60) {
    const action = active()
    const event = campusEventRegistry.get(action.eventId)!
    const before = { hunger: student().hunger, energy: student().energy }
    const finished = action.endTick === engine.meta.tickInDay + 1
    if (action.eventId === 'eat_at_canteen') {
      assert.ok(student().thought?.text.includes(String(action.args.meal_note)))
      if (finished) meals++
    }
    await engine.stepTick()
    assert.equal(student().hunger, bounded(bounded(before.hunger + (event.effects?.hungerDeltaPerSlot ?? 0)) +
      (finished ? event.effects?.hungerDeltaOnFinish ?? 0 : 0)))
    assert.equal(student().energy, bounded(bounded(before.energy + (event.effects?.energyDeltaPerSlot ?? 0)) +
      (finished ? event.effects?.energyDeltaOnFinish ?? 0 : 0)))
  }
  assert.equal(meals, 1)
  assert.equal(student().actionHistory.filter(h => h.eventId === 'eat_at_canteen').length, 1)
})

test('repair resumes an interrupted trip even when the replacement planner fails every time', async () => {
  const mock = new MockPlanner()
  const engine = await CampusSimulationEngine.create({
    planner: {
      planDay: mock.planDay.bind(mock),
      replanRemaining: () => [],
    },
  })
  const student = () => engine.students[0]
  assert.equal(student().schedule[0].eventId, 'move_to')
  await engine.stepTick()
  await engine.interruptAgent(student().id, '临时接电话')
  assert.ok(student().interruptedTrip)
  assert.equal(student().schedule[0].eventId, 'resume_move')
  assert.equal(student().schedule[0].slots, student().interruptedTrip?.remainingSlots)
  assertValid({
    ...ctx, currTick: engine.meta.tickInDay, currLocale: student().dorm, student: student(),
    interruptedTrip: student().interruptedTrip,
  }, student().schedule)
})

test('playback interpolates on the walking polyline and a paused fractional interruption preserves position', async t => {
  let now = 1000
  t.mock.method(performance, 'now', () => now)
  const engine = await CampusSimulationEngine.create({ msPerTick: 2000 })
  t.after(() => engine.dispose())
  const first = engine.students[0]
  const original = first.schedule[0]
  assert.equal(original.eventId, 'move_to')
  const target = String(original.args.target_locale)
  const fromNode = engine.routes.locales.get(first.dorm)!.arrival_node
  const toNode = engine.routes.locales.get(target)!.arrival_node
  const legs = engine.routes.plan(fromNode, toNode)!
  const walkingMinutes = legs.reduce((sum, leg) => sum + leg.edge.minutes * Math.abs(leg.end - leg.start), 0)
  await engine.play()
  for (const elapsed of [250, 750, 1250]) {
    now = 1000 + elapsed
    const actual = engine.snapshot().students[0]
    const sample = engine.routes.sample(legs, walkingMinutes * (elapsed / (2000 * original.slots)))!
    assert.equal(actual.locale, sample.locale)
    assert.ok(Math.hypot(actual.position[0] - sample.position[0], actual.position[1] - sample.position[1]) < 1e-6)
    assert.equal(engine.meta.tickInDay, 45)
  }
  await engine.pause()
  const paused = engine.snapshot().students[0].position
  now += 5000
  await engine.interruptAgent(first.id, '停下来问路')
  assert.deepEqual(engine.snapshot().students[0].position, paused)
  assert.equal(first.interruptedTrip?.remainingSlots, original.slots)
  assert.equal(first.interruptedTrip?.elapsedRatio, 0.625 / original.slots)
})

test('a two-slot walk started between ticks can resume its final slot before midnight', async t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const engine = await CampusSimulationEngine.create({ startTick: 142, msPerTick: 2000 })
  t.after(() => engine.dispose())
  await engine.play()
  now += 800
  await engine.pause()
  await engine.dispatch({ type: 'move', agentId: 'student_01', destination: 'home_02' })
  await engine.stepTick()
  await engine.interruptAgent('student_01', '接电话')
  assert.equal(engine.students[0].interruptedTrip?.remainingSlots, 1)
  assert.equal(engine.students[0].interruptedTrip?.elapsedRatio, 0.5)
  assert.equal(engine.students[0].schedule[0].eventId, 'resume_move')
  await engine.stepTick()
  assert.equal(engine.meta.day, 2)
  assert.equal(engine.meta.tickInDay, 0)
  assert.equal(engine.students[0].locale, 'home_02')
})
