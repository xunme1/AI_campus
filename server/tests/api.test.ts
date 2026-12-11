import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { test } from 'node:test'
import type { StudentPersona } from '../../src/shared/students'
import type { ServerToClientMsg } from '../../src/shared/simContracts'
import { CampusSimulationEngine } from '../engine'
import { handleCampusRequest } from '../index'
import { buildStudentSystemPrompt } from '../llm/prompts'
import type { PublicLlmConfig } from '../llm/config'

const origin = 'http://127.0.0.1:5176'
function api(engine: CampusSimulationEngine, path: string, method = 'GET', body?: unknown) {
  return handleCampusRequest(engine, new Request('http://127.0.0.1:8789' + path, {
    method, headers: { origin, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }))
}

test('handbook routes expose public world, grouped memories, routes and directional relationships', async t => {
  const engine = await CampusSimulationEngine.create({ sparse: true, startTick: 0, stateDir: null, env: {} })
  t.after(() => engine.dispose())
  const health = await api(engine, '/health')
  assert.equal(health.headers.get('access-control-allow-origin'), origin)
  assert.equal((await health.json()).studentCount, 6)
  const preflight = await api(engine, '/api/llm/config', 'OPTIONS')
  assert.equal(preflight.status, 204)
  assert.match(preflight.headers.get('access-control-allow-methods')!, /PATCH/)
  const world = await (await api(engine, '/api/world/state')).json()
  assert.ok(world.timetable.length && world.dailyMenu.breakfast.length && world.libraryBooks.length)
  assert.ok(world.bulletinBoards.plaza_bulletin_board.length && world.bulletinBoards.lecture_bulletin.length)
  const students = await (await api(engine, '/api/students')).json()
  assert.equal(students.length, 6)
  const student = students[0]
  assert.ok(student.personality && student.status)
  const memory = await (await api(engine, '/api/students/' + student.id + '/memory')).json()
  assert.ok(memory.todaySchedule.length)
  for (const field of ['environmentMemories', 'dialogueMemories', 'dreamSummaries']) assert.deepEqual(memory[field], [])
  const matrix = await (await api(engine, '/api/relationships')).json()
  assert.equal(Object.keys(matrix).length, 6)
  assert.equal(Object.keys(matrix[student.id]).length, 5)
  assert.deepEqual(matrix[student.id], memory.relationships)
  assert.equal((await api(engine, '/api/students/missing/memory')).status, 404)
  assert.equal((await api(engine, '/api/dev/dream', 'POST')).status, 200)
  const afterDream = await (await api(engine, '/api/students/' + student.id + '/memory')).json()
  assert.equal(afterDream.dreamSummaries[0].nightOfDay, 1)
})

test('persona PATCH persists, broadcasts and is immediately available to the student prompt', async t => {
  const stateDir = mkdtempSync(fileURLToPath(new URL('../../.test-api-', import.meta.url)))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const engine = await CampusSimulationEngine.create({ sparse: true, startTick: 0, stateDir, env: {} })
  t.after(() => engine.dispose())
  const id = engine.students[0].id
  let latest: ServerToClientMsg | undefined
  const off = engine.subscribe(msg => { latest = msg })
  t.after(off)
  const patch = { personality: '想到问题先画草图', hobbies: ['探访老楼', '速写'], speakingStyle: '先问一句你觉得呢' }
  const response = await api(engine, '/api/students/' + id + '/persona', 'PATCH', patch)
  assert.equal(response.status, 200)
  const updated = await response.json() as StudentPersona
  assert.deepEqual(updated.hobbies, patch.hobbies)
  const prompt = buildStudentSystemPrompt(updated)
  for (const value of [patch.personality, ...patch.hobbies, patch.speakingStyle]) assert.ok(prompt.includes(value))
  assert.equal(latest?.type, 'snapshot')
  if (latest?.type === 'snapshot') assert.equal(latest.frame.students[0].persona?.personality, patch.personality)
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir, 'personas.json'), 'utf8'))[id], patch)
  const invalid = await api(engine, '/api/students/' + id + '/persona', 'PATCH', { wakeTick: -1 })
  assert.equal(invalid.status, 400)
  assert.equal(engine.getStudents()[0].personality, patch.personality)
})

test('config PUT and GET never return credentials and masked edits preserve the original key', async t => {
  const engine = await CampusSimulationEngine.create({ sparse: true, startTick: 0, stateDir: null, env: {} })
  t.after(() => engine.dispose())
  const id = engine.students[0].id
  const key = 'sk-unit-test-api-1234'
  const settings = { providers: [
    { id: 'campus', name: '本地模型', baseUrl: 'http://127.0.0.1:11434/v1', model: 'local' },
    { id: 'seminar', name: '通识课堂', baseUrl: 'https://models.example.test/v1', model: 'student', apiKey: key },
  ], defaultProviderId: 'campus', studentProviders: { [id]: 'seminar' }, maxConcurrency: 2 }
  let snapshot = ''
  t.after(engine.subscribe(msg => { snapshot = JSON.stringify(msg) }))
  const saved = await api(engine, '/api/llm/config', 'PUT', settings)
  assert.equal(saved.status, 200)
  const publicConfig = await saved.json() as PublicLlmConfig
  const provider = publicConfig.providers[1]
  assert.equal(provider.hasApiKey, true)
  assert.match(provider.apiKeyPreview, /1234$/)
  assert.equal(Object.hasOwn(provider, 'apiKey'), false)
  assert.ok(!JSON.stringify(publicConfig).includes(key) && !snapshot.includes(key))
  assert.deepEqual(await (await api(engine, '/api/llm/config')).json(), publicConfig)
  provider.name = '新名称'
  const renamed = await api(engine, '/api/llm/config', 'PUT', publicConfig)
  assert.equal((await renamed.json()).providers[1].apiKeyPreview, provider.apiKeyPreview)
  const students = await (await api(engine, '/api/students')).json()
  assert.equal(students[0].providerId, 'seminar')
  assert.equal(students[1].providerId, 'campus')
  const bad = await handleCampusRequest(engine, new Request('http://localhost/api/llm/config', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"apiKey":' + key,
  }))
  assert.equal(bad.status, 400)
  assert.ok(!(await bad.text()).includes(key))
  const external = await handleCampusRequest(engine, new Request('http://localhost/api/llm/config', {
    method: 'PUT', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/json' },
    body: JSON.stringify({ providers: [] }),
  }))
  assert.equal(external.status, 403)
  assert.deepEqual((await (await api(engine, '/api/llm/config')).json()).providers.length, 2)
})

test('provider DELETE removes the provider, unbinds students/default, and rejects unknown or env providers', async t => {
  const stateDir = mkdtempSync(fileURLToPath(new URL('../../.test-api-del-', import.meta.url)))
  t.after(() => rmSync(stateDir, { recursive: true, force: true }))
  const engine = await CampusSimulationEngine.create({
    sparse: true, startTick: 0, stateDir,
    env: { LLM_BASE_URL: 'http://127.0.0.1:11434/v1', LLM_MODEL: 'env-local' },
  })
  t.after(() => engine.dispose())
  const id0 = engine.students[0].id
  const id1 = engine.students[1].id
  const saved = await api(engine, '/api/llm/config', 'PUT', {
    providers: [
      { id: 'env-default', name: '环境变量服务', baseUrl: 'http://127.0.0.1:11434/v1', model: 'env-local' },
      { id: 'custom-a', name: '自定义A', baseUrl: 'https://models.example.test/v1', model: 'a', apiKey: 'sk-del-test-9999' },
      { id: 'custom-b', name: '自定义B', baseUrl: 'https://models.example.test/v1', model: 'b', apiKey: 'sk-keep-test-8888' },
    ],
    defaultProviderId: 'custom-a',
    studentProviders: { [id0]: 'custom-a', [id1]: 'custom-b' },
    maxConcurrency: 3,
  })
  assert.equal(saved.status, 200)

  const missing = await api(engine, '/api/llm/providers/does-not-exist', 'DELETE')
  assert.equal(missing.status, 404)

  const envBlocked = await api(engine, '/api/llm/providers/env-default', 'DELETE')
  assert.equal(envBlocked.status, 400)

  let latest: ServerToClientMsg | undefined
  t.after(engine.subscribe(msg => { latest = msg }))
  const deleted = await api(engine, '/api/llm/providers/custom-a', 'DELETE')
  assert.equal(deleted.status, 200)
  const after = await deleted.json() as PublicLlmConfig
  assert.deepEqual(after.providers.map(p => p.id), ['env-default', 'custom-b'])
  assert.equal(after.defaultProviderId, undefined)
  assert.deepEqual(after.studentProviders, { [id1]: 'custom-b' })
  assert.ok(!JSON.stringify(after).includes('sk-keep-test-8888'))
  assert.equal(latest?.type, 'snapshot')
  if (latest?.type === 'snapshot') {
    assert.equal(latest.frame.students[0].providerId, undefined)
    assert.equal(latest.frame.students[1].providerId, 'custom-b')
  }
  const onDisk = JSON.parse(readFileSync(join(stateDir, 'llm-config.json'), 'utf8'))
  assert.deepEqual(onDisk.providers.map((p: { id: string }) => p.id), ['env-default', 'custom-b'])
})

test('a viewer can see the first wake-up barrier while its planner is still running', async t => {
  let announce!: () => void
  let release!: () => void
  const started = new Promise<void>(resolve => { announce = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const decide = async () => { announce(); await gate; return { attempts: 1, errors: [] } }
  const engine = CampusSimulationEngine.start({ startTick: 45, stateDir: null, env: {},
    planner: { planWakeUp: decide, planGap: decide } })
  t.after(() => { release(); engine.dispose() })
  await started
  const snapshots: Extract<ServerToClientMsg, { type: 'snapshot' }>[] = []
  t.after(engine.subscribe(msg => { if (msg.type === 'snapshot') snapshots.push(msg) }))
  assert.equal(snapshots[0].meta.barrierStatus, 'planning')
  assert.equal(snapshots[0].meta.thinkingAgentIds?.length, 6)
  const health = await api(engine, '/health')
  assert.equal((await health.json()).barrierStatus, 'planning')
  release()
  await engine.ready()
  assert.equal(snapshots.at(-1)?.meta.barrierStatus, 'ready')
  assert.ok(snapshots.at(-1)?.frame.students.every(s => s.schedule.length))
})
