import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import { campusEventRegistry } from '../../src/events'
import type { ActivityOption } from '../../src/shared/activities'
import type { PlannerContext, ScheduleStep } from '../../src/shared/simContracts'
import { calendar } from '../environment/calendar'
import { planFallbackSegment } from '../mockPlanner'
import { endLocale, ScheduleTools } from '../scheduleTools'
import { repairSchedule, ScheduleCursor, validateSparseSchedule } from '../validator'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const field = 'outdoor_sports_field'
const library = 'indoor_library'
const dining = 'indoor_dining_hall'
const cafe = 'indoor_flower_cafe'
const plaza = 'outdoor_plaza_01'
const option: ActivityOption = { id: 'only-known-after-reading', title: '校园声音实验', action: 'join_activity',
  locale: field, day: 6, untilDay: 6, startTick: 114, endTick: 126, interest: 80 }
const base: PlannerContext = { student: { id: 'student_01', name: '林知遥', dorm: 'home_01', energy: 76, hunger: 24 },
  topology, currLocale: field, day: 6, currTick: 114, weather: 'clear', activityOptions: [option] }
const dinner: ScheduleStep = { eventId: 'eat_at_canteen', locale: dining, startTick: 102, endTick: 104, slots: 2, args: {} }
const join: ScheduleStep = { eventId: 'join_activity', locale: field, startTick: 114, endTick: 118, slots: 4,
  args: { activity_id: option.id, slots: 4 } }

test('查看现场信息无需事先知情，且只在有现场信息的地点允许查看一帧', () => {
  for (const currLocale of [field, library, cafe, plaza]) {
    const cursor = new ScheduleCursor({ ...base, currLocale, activityOptions: undefined })
    assert.equal(cursor.append('inspect_activity', { activity_id: option.id }), false)
    assert.equal(cursor.append('inspect_activity', {}), true)
    assert.equal(cursor.steps[0].slots, 1)
  }
  assert.equal(new ScheduleCursor({ ...base, currLocale: dining }).append('inspect_activity', {}), false)
  const menu = JSON.stringify(campusEventRegistry.listAll())
  for (const activity of calendar(base.day)) assert.ok(!menu.includes(activity.id) && !menu.includes(activity.title))
  assert.ok(!campusEventRegistry.listPairActivities().some(event => ['join_activity', 'inspect_activity'].includes(event.id)))
})

test('参加活动必须本人已知、地点相符，且全程位于开放窗口内', () => {
  const allowed = (ctx: Partial<PlannerContext> = {}, slots = 4, id = option.id) =>
    new ScheduleCursor({ ...base, ...ctx }).append('join_activity', { slots, activity_id: id })
  assert.ok(allowed())
  assert.ok(allowed({ currTick: 125 }, 1))
  assert.ok(allowed({ day: 7, activityOptions: [{ ...option, untilDay: 8 }] }))
  for (const slots of [0, 5, 1.5]) assert.ok(!allowed({}, slots))
  assert.ok(!allowed({}, 1, 'guessed'))
  assert.ok(!allowed({ currTick: 125 }, 2))
  for (const ctx of [{ activityOptions: undefined }, { activityOptions: [{ ...option, action: 'inspect_activity' as const }] },
    { day: 5 }, { day: 7 }, { currLocale: cafe }, { currTick: 113 }, { currTick: 126 }]) assert.ok(!allowed(ctx))
  const unknown = new ScheduleTools({ ...base, activityOptions: [] }, [])
  const rejected = unknown.execute('plan_schedule_segment', { steps: [join] })
  assert.equal(rejected.ok, false)
  assert.ok(!rejected.message.includes(option.title) && !rejected.message.includes(option.id))
})

test('旧日程不因个人选项改变而阻塞空档，但改单仍需重新校验', () => {
  const ctx = { ...base, currTick: 112 }
  const tools = new ScheduleTools({ ...ctx, activityOptions: [] }, [join])
  const wait = { eventId: 'idle', locale: field, startTick: 112, endTick: 114, slots: 2, args: { slots: 2 } }
  assert.ok(tools.execute('plan_schedule_segment', { steps: [wait] }).ok)
  assert.ok(!tools.execute('modify_schedule_step', { startTick: 114, step: join, reason: '重新选择活动' }).ok)
  const repaired = repairSchedule({ ...ctx, schedule: [join] })
  assert.equal(repaired.find(s => s.eventId === 'join_activity')?.startTick, 114)
})

test('空档为有兴趣的活动预留路程，到场前只掌握线索时先看告示再决定', () => {
  const ctx = { ...base, currLocale: dining, currTick: 106 }
  const before = planFallbackSegment(ctx, [dinner])
  const last = before.at(-1)!
  const from = endLocale(last)
  assert.equal(last.endTick + topology.slots_10min[from][field], option.startTick)
  const depart = { ...ctx, currTick: last.endTick, currLocale: from }
  const steps = planFallbackSegment(depart, [dinner, ...before])
  assert.ok(validateSparseSchedule({ ...depart, schedule: steps }).ok)
  assert.equal(steps.at(-1)?.eventId, 'join_activity')
  assert.equal(steps.at(-1)?.startTick, 114)
  assert.equal(steps.at(-1)?.args.activity_id, option.id)
  const inspect = planFallbackSegment({ ...base, currLocale: library,
    activityOptions: [{ ...option, action: 'inspect_activity', title: '远处有声音' }] }, [dinner])
  assert.deepEqual(inspect.map(s => s.eventId), ['move_to', 'inspect_activity'])
  assert.deepEqual(inspect.at(-1)?.args, {})
})

test('活动不能挤占指令、在途路程、约定和生理需求', () => {
  const first = (overrides: Partial<PlannerContext>) => planFallbackSegment({ ...base, ...overrides }, [dinner])[0]
  assert.equal(first({ requestedDestination: cafe }).args.target_locale, cafe)
  assert.equal(first({ interruptedTrip: { fromLocale: field, targetLocale: cafe, totalSlots: 2, remainingSlots: 1,
    elapsedRatio: 0.5 } }).eventId, 'resume_move')
  assert.equal(first({ student: { ...base.student, hunger: 90 } }).args.target_locale, dining)
  assert.equal(first({ student: { ...base.student, energy: 12 } }).args.target_locale, base.student.dorm)
  const appointment = { ...dinner, startTick: 119, endTick: 121, eventId: 'dine_together', args: { appointment_id: 'reserved' } }
  const steps = planFallbackSegment(base, [dinner, appointment])
  assert.ok(steps.every(s => s.approachForAppointmentId === 'reserved'))
  assert.equal(steps.at(-1)?.endTick, appointment.startTick)
})

test('即使恰好在下一段日程开场，也会在本段留足出发时间', () => {
  const ctx = { ...base, currTick: 72, currLocale: dining,
    activityOptions: [{ ...option, locale: cafe, startTick: 84, endTick: 108 }] }
  const before = planFallbackSegment(ctx, [{ ...dinner, startTick: 68, endTick: 70 }])
  const last = before.at(-1)!
  assert.equal(last.endTick + topology.slots_10min[endLocale(last)][cafe], 84)
})

test('上课前预留到教学楼的时间，宽松的活动窗口先安排未完成的主要目标', () => {
  const ctx = { ...base, currLocale: library, currTick: 86, activityOptions: [{ ...option, startTick: 84, endTick: 108 }] }
  const arrival = ctx.currTick + topology.slots_10min[library][field]
  const startTick = arrival + topology.slots_10min[field].indoor_teaching_building
  const course = { courseName: '通识课', targetStudentIds: [base.student.id], startTick, endTick: startTick + 6 }
  const busy = planFallbackSegment(ctx, [], [course])
  assert.equal(busy.at(-1)?.eventId, 'attend_class')
  assert.equal(busy.at(-1)?.startTick, startTick)
  const gap = planFallbackSegment(ctx, [], [{ ...course, startTick: startTick + 1 }])
  assert.equal(gap.at(-1)?.eventId, 'join_activity')
  assert.equal(gap.at(-1)?.endTick, arrival + 1)
  const study = planFallbackSegment({ ...ctx, goals: [{ id: 'daily', day: 6, kind: 'primary', title: '建筑作业',
    reason: '完成草图', status: 'pending', locale: library, eventId: 'study_in_library' }] }, [])
  assert.equal(study[0].eventId, 'study_in_library')
})
