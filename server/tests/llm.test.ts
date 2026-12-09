import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import test from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import { defaultPersonas } from '../../src/shared/students'
import { type ChatMessage, LlmError, OpenAiCompatibleClient } from '../llm/client'
import { LlmConfigStore } from '../llm/config'
import { LlmPlanner } from '../llm/planner'
import { buildDreamPrompts, buildPlanningPrompt, SCHEDULE_TOOLS, type PlanningInput } from '../llm/prompts'
import { ScheduleTools } from '../scheduleTools'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const local = { id: 'local', name: '宿舍电脑', model: 'local-chat', baseUrl: 'http://127.0.0.1:11434/v1' }
const remote = { id: 'remote', name: '远端服务', model: 'campus-chat', baseUrl: 'https://campus.invalid/v1/', apiKey: 'test-provider-key-123456' }
const messages: ChatMessage[] = [{ role: 'user', content: '安排上午' }]
const idle = { startTick: 42, endTick: 45, slots: 3, locale: 'home_01', eventId: 'idle', args: { slots: 3 } }

function freshConfig(maxConcurrency = 3) {
  const store = new LlmConfigStore({ stateDir: null, env: {} })
  store.replace({ providers: [local, remote], defaultProviderId: local.id, studentProviders: { student_01: remote.id }, maxConcurrency })
  return store
}

function completion(content: unknown) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
}

function call(name: string, args: unknown, id = 'call_1') {
  return Response.json({ choices: [{ message: { content: null, tool_calls: [
    { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
  ] } }] })
}

function planningInput(): PlanningInput {
  const persona = defaultPersonas[0]
  return {
    day: 2, currTick: 42, currLocale: persona.dorm, weather: 'cloudy', persona,
    student: { ...persona, hunger: 45, energy: 71 }, topology, schedule: [], relationships: {},
    memory: { todaySchedule: [], environmentMemories: [], dialogueMemories: [], dreamSummaries: [] },
    world: { timetable: [], bulletinBoards: { plaza_bulletin_board: [], lecture_bulletin: [] }, dailyMenu: { breakfast: [], lunch: [], dinner: [] }, libraryBooks: [] },
  }
}

test('routes each student to its bound provider with the exact model, endpoint, auth and parameters', async () => {
  const store = freshConfig()
  const publicConfig = store.getPublic()
  const [onCampus, hosted] = publicConfig.providers
  assert.equal(onCampus.hasApiKey, false)
  assert.ok(hosted.hasApiKey && hosted.apiKeyPreview.endsWith('3456'))
  assert.ok(!JSON.stringify(publicConfig).includes(remote.apiKey))
  assert.ok(!('apiKey' in hosted))
  store.replace({ ...publicConfig, providers: [onCampus, { ...hosted, temperature: 0, maxTokens: 333 }] })

  const seen = new Map<string, { url: string; auth: string | null }>()
  const client = new OpenAiCompatibleClient(store, { fetchImpl: async (url, init) => {
    const body = JSON.parse(String(init?.body))
    seen.set(body.model, { url: String(url), auth: new Headers(init?.headers).get('authorization') })
    assert.equal(init?.redirect, 'error')
    assert.ok(init?.signal instanceof AbortSignal)
    assert.deepEqual(body.tools, SCHEDULE_TOOLS)
    if (body.model === remote.model) {
      assert.equal(body.temperature, 0)
      assert.equal(body.max_tokens, 333)
      return call('plan_schedule_segment', { steps: [idle] })
    }
    return completion({ steps: [idle] })
  } })
  const [routed, defaulted] = await Promise.all(['student_01', 'student_02'].map(id => client.complete(id, { tools: SCHEDULE_TOOLS, messages })))
  assert.deepEqual(seen.get(remote.model), { url: 'https://campus.invalid/v1/chat/completions', auth: 'Bearer ' + remote.apiKey })
  assert.deepEqual(seen.get(local.model), { url: local.baseUrl + '/chat/completions', auth: null })
  assert.deepEqual(routed.calls[0], { id: 'call_1', name: 'plan_schedule_segment', args: { steps: [idle] } })
  assert.deepEqual(defaulted.json, { steps: [idle] })

  const masked = store.getPublic()
  masked.providers[1].baseUrl = 'https://another.invalid/v1'
  assert.equal(store.replace(masked).providers[1].hasApiKey, false)
  await assert.rejects(client.complete('student_01', { messages }), { code: 'missing_key' })
})

test('loads isolated settings and an environment provider, and keeps environment credentials off disk', t => {
  const stateDir = mkdtempSync(fileURLToPath(new URL('../../.test-llm-', import.meta.url)))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const env = { LLM_BASE_URL: local.baseUrl, LLM_MODEL: local.model, OPENAI_API_KEY: 'env-only-key', LLM_MAX_CONCURRENCY: '2' }
  const config = new LlmConfigStore({ stateDir, env })
  const registered = config.getPublic()
  assert.equal(config.maxConcurrency, 2)
  assert.equal(config.resolve('student_04')?.apiKey, env.OPENAI_API_KEY)
  config.replace({ ...registered, providers: [...registered.providers, remote], defaultProviderId: remote.id })
  const disk = readFileSync(join(stateDir, 'llm-config.json'), 'utf8')
  assert.ok(!disk.includes(env.OPENAI_API_KEY))
  const reload = new LlmConfigStore({ stateDir, env })
  assert.equal(reload.resolve('student_04')?.apiKey, remote.apiKey)
  assert.ok(!JSON.stringify(reload.getPublic()).includes(remote.apiKey))
  const edited = reload.getPublic()
  edited.providers[0].apiKeyEnv = 'UNRELATED_ENV_VAR'
  assert.throws(() => reload.replace(edited), /环境变量/)
  assert.equal(reload.getPublic().providers[0].apiKeyEnv, 'OPENAI_API_KEY')
  reload.replace({ ...reload.getPublic(), defaultProviderId: undefined })
  assert.equal(JSON.parse(readFileSync(join(stateDir, 'llm-config.json'), 'utf8')).defaultProviderId, null)
  assert.equal(new LlmConfigStore({ stateDir, env }).providerIdFor('student_04'), undefined)
  assert.equal(new LlmConfigStore({ stateDir: null, env: { OPENAI_API_KEY: 'x' } }).resolve('s')?.baseUrl, 'https://api.openai.com/v1')
})

test('one FIFO semaphore limits simultaneous calls across both providers', async () => {
  let active = 0
  let peak = 0
  const arrived: string[] = []
  const client = new OpenAiCompatibleClient(freshConfig(2), { fetchImpl: async (_url, init) => {
    active++
    peak = Math.max(peak, active)
    arrived.push(JSON.parse(String(init?.body)).messages[0].content)
    await new Promise(resolve => setTimeout(resolve, 8))
    active--
    return completion({ success: true })
  } })
  await Promise.all(Array.from({ length: 7 }, (_, index) => client.complete(index % 2 ? 'student_01' : 'student_02', {
    messages: [{ role: 'user', content: String(index) }],
  })))
  assert.equal(peak, 2)
  assert.deepEqual(arrived, ['0', '1', '2', '3', '4', '5', '6'])
})

test('a timeout frees the next slot and HTTP failures never echo provider error bodies or keys', async t => {
  const store = freshConfig(1)
  const config = store.getPublic()
  config.providers[1].timeoutMs = 20
  store.replace(config)
  const keepAlive = setTimeout(() => {}, 1000)
  t.after(() => clearTimeout(keepAlive))
  let calls = 0
  const client = new OpenAiCompatibleClient(store, { fetchImpl: async () => {
    calls++
    if (calls === 1) return new Promise<Response>(() => {})
    if (calls === 2) return new Response('Bearer ' + remote.apiKey, { status: 503 })
    return completion({ ready: true })
  } })
  const timeout = assert.rejects(client.complete('student_01', { messages }), { code: 'timeout' })
  const failed = assert.rejects(client.complete('student_01', { messages }), (err: unknown) => {
    assert.ok(err instanceof LlmError && err.status === 503)
    assert.ok(!String(err).includes(remote.apiKey))
    return true
  })
  const good = client.complete('student_02', { messages })
  await Promise.all([timeout, failed])
  assert.deepEqual((await good).json, { ready: true })
})

test('tool-less providers can request the same atomic mutation as plain JSON', async () => {
  const input = planningInput()
  const draft = new ScheduleTools(input, [])
  let calls = 0
  const client = new OpenAiCompatibleClient(freshConfig(), { fetchImpl: async (_url, init) => {
    const body = JSON.parse(String(init?.body))
    calls++
    if (body.tools) return new Response('tools unsupported', { status: 400 })
    assert.match(body.messages.at(-1).content, /"arguments"/)
    return completion({ name: 'plan_schedule_segment', arguments: { steps: [idle] } })
  } })
  const result = await new LlmPlanner(client).planGap(input, draft.execute)
  assert.deepEqual(result, { attempts: 1, errors: [] })
  assert.equal(calls, 2)
  assert.deepEqual(draft.schedule, [idle])
})

test('dry-run corrections travel in tool responses with matching OpenAI call IDs and stop at three attempts', async () => {
  for (const eventuallyValid of [true, false]) {
    const input = planningInput()
    const draft = new ScheduleTools(input, [])
    let requests = 0
    let feedback = ''
    const planner = new LlmPlanner(new OpenAiCompatibleClient(freshConfig(), { fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      requests++
      if (requests > 1) {
        const correction = body.messages.at(-1)
        assert.equal(correction.role, 'tool')
        assert.equal(correction.tool_call_id, 'ticket_' + (requests - 1))
        assert.match(correction.content, /起止帧/)
        feedback = correction.content
      }
      const step = eventuallyValid && requests === 2 ? idle : { ...idle, startTick: 99 }
      return call('plan_schedule_segment', { steps: [step] }, 'ticket_' + requests)
    } }))
    const report = await planner.planWakeUp(input, draft.execute)
    assert.equal(requests, eventuallyValid ? 2 : 3)
    assert.equal(report.attempts, requests)
    assert.ok(report.errors.every(message => message === feedback))
    assert.deepEqual(draft.schedule, eventuallyValid ? [idle] : [])
  }
})

test('planning and dream input use active memories, without injecting archived verbatim entries into the next day', () => {
  const input = planningInput()
  const memory = { ...input.memory, archivedDays: [{ day: 1, dialogueMemories: ['昨日逐字对话哨兵'] }],
    dreamSummaries: [{ nightOfDay: 1, summary: '依稀记得食堂的桂花香。', fuzzyHighlights: ['桂花'], unresolvedWishes: [], createdAt: 'today' }] }
  input.memory = memory
  const planning = buildPlanningPrompt(input)
  assert.doesNotMatch(planning, /昨日逐字对话哨兵/)
  assert.match(planning, /食堂的桂花香/)
  assert.match(planning, /今日课程表/)
  assert.match(planning, /slots_10min/)
  const dreams = buildDreamPrompts(input)
  assert.doesNotMatch(JSON.stringify(dreams), /昨日逐字对话哨兵/)
  assert.match(JSON.stringify(dreams), /relationshipUpdates/)
})
