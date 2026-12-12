import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import { defaultPersonas } from '../../src/shared/students'
import { OpenAiCompatibleClient } from '../llm/client'
import { LlmConfigStore } from '../llm/config'
import { LlmPlanner } from '../llm/planner'
import type { PlanningInput } from '../llm/prompts'
import { ScheduleTools } from '../scheduleTools'
import { validateSparseSchedule } from '../validator'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const persona = defaultPersonas[0]
const input: PlanningInput = {
  day: 2, currTick: 42, currLocale: persona.dorm, weather: 'clear', persona,
  student: { ...persona, hunger: 45, energy: 71 }, topology, schedule: [], relationships: {},
  memory: { todaySchedule: [], environmentMemories: [], dialogueMemories: [], dreamSummaries: [] },
  world: { timetable: [], bulletinBoards: { plaza_bulletin_board: [], lecture_bulletin: [] },
    dailyMenu: { breakfast: [], lunch: [], dinner: [] }, libraryBooks: [] },
}
const idle = { startTick: 42, endTick: 45, locale: persona.dorm, eventId: 'idle', args: { reason: '等雨停' } }
const complete = { ...idle, slots: 3, args: { ...idle.args, slots: 3 } }
const plan = 'plan_schedule_segment'

function clientFor(fetchImpl: typeof fetch, timeoutMs?: number) {
  const store = new LlmConfigStore({ stateDir: null, env: {} })
  store.replace({ providers: [{ id: 'test', name: '测试', model: 'test-model', baseUrl: 'https://test.invalid/v1',
    apiKey: 'private-credential', timeoutMs }], defaultProviderId: 'test', studentProviders: {} })
  return new OpenAiCompatibleClient(store, { fetchImpl })
}

test('schedule submissions and edits derive bounded durations without changing source data or accepting conflicts', () => {
  assert.ok(validateSparseSchedule({ ...input, schedule: [{ ...idle, slots: 3 }] }).ok)
  for (const step of [idle, { ...idle, slots: 3 }, { ...idle, args: complete.args }, complete]) {
    const draft = new ScheduleTools(input, [])
    const original = structuredClone(step)
    const result = draft.execute(plan, { steps: [step] })
    assert.ok(result.ok, result.message)
    assert.deepEqual(draft.schedule, [complete])
    assert.deepEqual(step, original)
  }
  const draft = new ScheduleTools(input, [complete])
  const edit = (step: unknown) => draft.execute('modify_schedule_step', { startTick: 42, step, reason: '准备出门' })
  for (const patch of [{ slots: 4 }, { slots: null }, { args: { slots: 2 } }, { args: { slots: '3' } },
    { endTick: 49 }, { endTick: 42.5 }, { args: null }]) {
    assert.equal(edit({ ...idle, ...patch }).ok, false)
    assert.deepEqual(draft.schedule, [complete])
    assert.equal(draft.removed.length, 0)
  }
  assert.ok(edit({ ...idle, endTick: 44 }).ok)
  assert.equal(draft.schedule[0].slots, 2)
  assert.equal(draft.schedule[0].args.slots, 2)
})

test('an inferred duration cannot override registry travel costs or fixed durations', () => {
  const hall = 'indoor_dining_hall'
  const travel = topology.slots_10min[persona.dorm][hall]
  const move = { ...idle, eventId: 'move_to', args: { target_locale: hall }, endTick: 42 + travel }
  const meal = { startTick: move.endTick, endTick: move.endTick + 2, eventId: 'eat_at_canteen', locale: hall, args: {} }
  const draft = new ScheduleTools(input, [])
  assert.equal(draft.execute(plan, { steps: [{ ...move, endTick: move.endTick + 1,
    args: { ...move.args, slots: travel + 1 } }] }).ok, false)
  assert.equal(draft.execute(plan, { steps: [move, { ...meal, args: { slots: 3 } }] }).ok, false)
  assert.equal(draft.execute(plan, { steps: [move, { ...meal, endTick: meal.endTick + 1 }] }).ok, false)
  assert.ok(draft.execute(plan, { steps: [move, meal] }).ok)
  assert.deepEqual(draft.schedule, [{ ...move, slots: travel }, { ...meal, slots: 2 }])
})

test('both tool and JSON plans need only start and end ticks, with retries distinct from HTTP fallback', async () => {
  for (const tools of [true, false]) {
    const draft = new ScheduleTools(input, [])
    const client = clientFor(async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      assert.ok(!('purpose' in body) && !('retry' in body))
      if (body.tools) {
        const schema = body.tools[0].function.parameters.properties.steps.items
        assert.ok(!schema.required.includes('slots'))
        if (!tools) return new Response(null, { status: 422 })
      }
      const args = { steps: [idle] }
      const message = tools
        ? { tool_calls: [{ id: 'plan', function: { name: plan, arguments: JSON.stringify(args) } }] }
        : { content: JSON.stringify(args) }
      return Response.json({ choices: [{ message }] })
    })
    const result = await new LlmPlanner(client).planGap(input, draft.execute)
    assert.deepEqual(result, { attempts: 1, errors: [] })
    assert.deepEqual(draft.schedule, [complete])
    const [{ avgMs, maxMs, ...row }] = client.getStats()
    assert.ok(avgMs >= 0 && maxMs === avgMs)
    assert.deepEqual(row, { studentId: persona.id, purpose: 'plan', calls: 1, succeeded: 1, failed: 0,
      cancelled: 0, timeouts: 0, retries: 0, httpRequests: tools ? 1 : 2 })
    client.getStats()[0].calls = -1
    assert.equal(client.getStats()[0].calls, 1)
  }
})

test('per-student statistics distinguish parse errors, retries, cancellation and timeout without retaining content', async t => {
  const keepAlive = setTimeout(() => {}, 2000)
  t.after(() => clearTimeout(keepAlive))
  const abort = new AbortController()
  let count = 0
  const client = clientFor(async () => {
    count++
    if (count === 1) return new Response('private-error')
    if (count === 2) return Response.json({ choices: [{ message: { content: JSON.stringify([idle]) } }] })
    if (count === 3) abort.abort()
    return new Promise<Response>(() => {})
  }, 20)
  const planner = new LlmPlanner(client)
  assert.equal((await planner.planGap(input, new ScheduleTools(input, []).execute)).attempts, 2)
  await assert.rejects(client.complete(persona.id, { messages: [], purpose: 'social' }, abort.signal), { name: 'AbortError' })
  const timeout = await planner.planGap(input, new ScheduleTools(input, []).execute)
  assert.equal(timeout.attempts, 1)
  assert.match(timeout.errors[0], /超时/)
  const stats = client.getStats()
  assert.doesNotMatch(JSON.stringify(stats), /private-|test-model|test.invalid|等雨停/)
  assert.equal(stats.length, 2)
  const [{ avgMs, maxMs, ...row }, social] = stats
  assert.ok(maxMs > 0 && avgMs <= maxMs)
  assert.deepEqual(row, { studentId: persona.id, purpose: 'plan', calls: 3, succeeded: 1, failed: 1,
    cancelled: 0, timeouts: 1, retries: 1, httpRequests: 3 })
  assert.equal(social.purpose, 'social')
  assert.equal(social.cancelled, 1)
  assert.equal(social.timeouts, 0)
})
