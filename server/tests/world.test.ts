import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import type { ScheduleStep } from '../../src/shared/simContracts'
import { defaultPersonas } from '../../src/shared/students'
import { dream_consolidate } from '../dream'
import { OpenAiCompatibleClient } from '../llm/client'
import { LlmConfigStore } from '../llm/config'
import { buildPlanningPrompt, buildStudentSystemPrompt } from '../llm/prompts'
import { MemoryStore } from '../memoryStore'
import { PersonaStore } from '../personas'
import { RelationshipStore } from '../relationships'
import { validateSchedule } from '../validator'
import { WorldStateStore } from '../worldState'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const [writer, reader, other] = defaultPersonas
const plaza = 'outdoor_plaza_01'
const classroom = 'indoor_teaching_building'
function dir(t: TestContext) {
  const path = mkdtempSync(fileURLToPath(new URL('../../.world-test-', import.meta.url)))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
function step(eventId: string, locale: string, startTick: number, slots: number, args: Record<string, unknown> = {}): ScheduleStep {
  return { eventId, locale, startTick, slots, endTick: startTick + slots, args }
}

test('published posters persist on one board and readers see the titles and verbatim contents that were present at completion', t => {
  const state = dir(t)
  let world = new WorldStateStore(topology, state)
  const memory = new MemoryStore(state)
  const poster = { title: '周三换书', content: '午饭后在南门碰头，我带了两本散文。' }
  world.finishStep(writer, step('post_campus_bulletin', plaza, 60, 1, poster), 1, memory)
  world = new WorldStateStore(topology, state)
  world.finishStep(writer, step('post_campus_bulletin', plaza, 60, 1, poster), 1, memory)
  assert.equal(world.snapshot().bulletinBoards.plaza_bulletin_board.filter(p => p.title === poster.title).length, 1)
  assert.equal(memory.get(writer.id).environmentMemories.length, 1)
  world.finishStep(reader, step('read_bulletin_board', plaza, 61, 1), 1, memory)
  world.finishStep(reader, step('read_bulletin_board', classroom, 100, 1), 1, memory)
  const [onPlaza, inClassroom] = new MemoryStore(state).get(reader.id).environmentMemories
  assert.ok(onPlaza.summary.includes(poster.title) && onPlaza.summary.includes(poster.content))
  assert.deepEqual(onPlaza.details.posts, world.snapshot().bulletinBoards.plaza_bulletin_board)
  assert.ok(!inClassroom.summary.includes(poster.title))
  assert.ok(world.snapshot().libraryBooks.includes('失眠者年鉴'))
  assert.notDeepEqual(world.snapshot(1).dailyMenu, world.snapshot(2).dailyMenu)
  assert.equal(JSON.parse(readFileSync(join(state, 'world.json'), 'utf8')).day, 2)
})

test('attendance counts only occupied class slots across interruptions and restarts; skipping is a valid dry-run', t => {
  const state = dir(t)
  let world = new WorldStateStore(topology, state)
  const memory = new MemoryStore(state)
  const course = world.snapshot(1).timetable[0]
  const count = course.endTick - course.startTick
  const attend = step('attend_class', classroom, course.startTick, count, { slots: count })
  const skip = step('idle', plaza, course.startTick, count, { slots: count, reason: '今天头晕，坐会儿' })
  for (const [person, action] of [[writer, attend], [reader, skip]] as const) {
    const ctx = { topology, currTick: course.startTick, currLocale: action.locale, day: 1,
      weather: 'clear' as const, student: { ...person, hunger: 0, energy: 80 }, schedule: [action], allowGaps: true }
    assert.equal(validateSchedule(ctx).ok, true)
  }
  for (let tick = course.startTick; tick < course.endTick; tick++) {
    if (tick === course.startTick + 3) world = new WorldStateStore(topology, state)
    for (const [person, action] of [[writer, attend], [reader, skip], [other, tick < course.startTick + 2 ? skip : attend]] as const) {
      world.observeSlot({ id: person.id, locale: action.locale }, action, 1, tick + 1, memory)
      world.observeSlot({ id: person.id, locale: action.locale }, action, 1, tick + 1, memory)
    }
  }
  world.finishStep(writer, attend, 1, memory)
  const [presence, recollection] = memory.get(writer.id).environmentMemories
  assert.equal(presence.details.status, 'attended')
  assert.ok(recollection.summary.includes(course.courseName) && recollection.summary.includes(course.topic))
  assert.equal(memory.get(reader.id).environmentMemories[0].details.status, 'skipped')
  assert.equal(memory.get(other.id).environmentMemories[0].details.status, 'late')
  assert.equal(memory.get(other.id).environmentMemories[0].details.attended, count - 2)
})

test('meals and books record items actually available that day', () => {
  const world = new WorldStateStore(topology, null)
  const memory = new MemoryStore(null)
  const { dailyMenu, libraryBooks } = world.snapshot()
  world.finishStep(writer, step('eat_at_canteen', 'indoor_dining_hall', 72, 2, { meal_note: dailyMenu.lunch[1] }), 1, memory)
  world.finishStep(writer, step('study_in_library', 'indoor_library', 76, 2, { slots: 2, book_title: libraryBooks[2] }), 1, memory)
  world.finishStep(writer, step('drink_at_cafe', 'indoor_flower_cafe', 85, 2, { slots: 2, drink: '桂花拿铁' }), 1, memory)
  const entries = memory.get(writer.id).environmentMemories
  assert.equal(entries[0].details.dish, dailyMenu.lunch[1])
  assert.equal(entries[1].details.book, libraryBooks[2])
  assert.equal(entries[2].details.drink, '桂花拿铁')
})

test('persona overrides round-trip, update the next system prompt, and reject an invalid edit atomically', t => {
  const state = dir(t)
  const personas = new PersonaStore(state)
  personas.update(writer.id, { name: '知遥', hobbies: ['写生', '做模型'], personality: '怕吵', speakingStyle: '语速很慢',
    customNotes: '今天带了彩铅', look: { accent: '#aabbcc' } })
  const updated = new PersonaStore(state).get(writer.id)
  assert.equal(updated.look.accent, '#aabbcc')
  assert.equal(updated.look.hair, writer.look.hair)
  const prompt = buildStudentSystemPrompt(updated)
  for (const text of ['怕吵', '写生、做模型', '语速很慢', '今天带了彩铅']) assert.ok(prompt.includes(text))
  assert.throws(() => personas.update(writer.id, { name: '错误覆盖', wakeTick: 144 }), /wakeTick/)
  assert.equal(personas.get(writer.id).name, '知遥')
  assert.equal(new PersonaStore(state).get(writer.id).name, '知遥')
  const relationships = new RelationshipStore(defaultPersonas, state)
  relationships.refreshPersona(updated)
  const peer = relationships.getRelationships(reader.id)[writer.id]
  assert.equal(peer.targetName, '知遥')
  assert.ok(peer.memo.includes(updated.major))
})

test('nightly reflection archives full dialogue once, retains fuzzy first-person memory and updates only actual peers', async t => {
  const state = dir(t)
  const memory = new MemoryStore(state)
  const relationships = new RelationshipStore(defaultPersonas, state)
  const realLine = '下次我带蓝色封面的那个版本，你帮我找折过的那页。'
  const action = step('idle', plaza, 60, 2, { slots: 2 })
  memory.syncSchedule(writer.id, 1, [action], 1)
  memory.recordDialogue(writer.id, { day: 1, tick: 62, locale: plaza, peerIds: [reader.id], summary: '一起约着去换书', lines: [realLine] })
  const env = { day: 1, tick: 63, locale: plaza, eventId: 'post_campus_bulletin', summary: '发了换书通知', details: { title: '换书' } }
  memory.recordEnvironment(writer.id, env)
  const config = new LlmConfigStore({ stateDir: null, env: { LLM_BASE_URL: 'http://127.0.0.1:1234/v1', LLM_MODEL: 'test-dream' } })
  let requests = 0
  const client = new OpenAiCompatibleClient(config, { fetchImpl: async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    requests++
    assert.ok(JSON.stringify(messages).includes(realLine))
    const json = { dreamSummary: '我还记得，广场上的那个换书约定让人挺盼着的。', fuzzyHighlights: ['换书的约定', '广场上的海报'],
      unresolvedWishes: ['把书放进包里'], relationshipUpdates: [
        { peerId: reader.id, affinityDelta: 4, familiarityDelta: 5, memo: '都爱收旧书，聊得来。', tag: '书友' },
        { peerId: other.id, affinityDelta: 80, memo: '凭空编的互动' },
      ] }
    return Response.json({ choices: [{ message: { content: JSON.stringify(json) } }] })
  } })
  const input = { persona: writer, day: 1, memory, relationships, client }
  const dream = await dream_consolidate({ ...input, advanceDay: false })
  assert.equal(memory.get(writer.id).environmentMemories.length, 0)
  memory.recordEnvironment(writer.id, { ...env, tick: 64, summary: '睡前最后一条' })
  await dream_consolidate({ ...input, advanceDay: false })
  await dream_consolidate(input)
  await dream_consolidate(input)
  assert.equal(requests, 1)
  const saved = new MemoryStore(state).get(writer.id)
  assert.equal(saved.day, 2)
  assert.equal(Object.hasOwn(memory.active(writer.id), 'archivedDays'), false)
  assert.equal(saved.archivedDays.length, 1)
  assert.equal(saved.archivedDays[0].dialogueMemories[0].lines[0], realLine)
  assert.equal(saved.archivedDays[0].environmentMemories.length, 2)
  assert.equal(saved.archivedDays[0].todaySchedule[0].status, 'completed')
  assert.deepEqual(saved.environmentMemories, [])
  assert.deepEqual(saved.dialogueMemories, [])
  assert.deepEqual(saved.dreamSummaries, [dream])
  const peerStore = new RelationshipStore(defaultPersonas, state)
  const peers = peerStore.getRelationships(writer.id)
  assert.equal(peers[reader.id].affinity, 4)
  assert.equal(peers[reader.id].memo, '都爱收旧书，聊得来。')
  assert.equal(peers[reader.id].history.length, 1)
  assert.equal(peers[other.id].affinity, 0)
  assert.equal(peerStore.getRelationships(reader.id)[writer.id].affinity, 0)
  const nextPrompt = buildPlanningPrompt({ persona: writer, schedule: [], memory: saved, relationships: peers,
    world: new WorldStateStore(topology, state).snapshot(2), day: 2, currTick: 44, currLocale: writer.dorm, topology,
    student: { ...writer, energy: 70, hunger: 20 }, weather: 'clear' })
  assert.ok(nextPrompt.includes(dream.summary))
  assert.ok(!nextPrompt.includes(realLine))
  assert.ok(!nextPrompt.includes('睡前最后一条'))
})

test('offline dream uses actual memories, keeps highlights brief and clamps directional scores', async () => {
  const memory = new MemoryStore(null)
  const relationships = new RelationshipStore(defaultPersonas, null)
  relationships.updateRelationship(writer.id, reader.id, { affinity: 999, familiarity: -100 })
  assert.equal(relationships.getRelationships(writer.id)[reader.id].affinity, 100)
  assert.equal(relationships.getRelationships(writer.id)[reader.id].familiarity, 0)
  memory.recordDialogue(writer.id, { day: 1, tick: 3, locale: plaza, peerIds: [reader.id], summary: '互相介绍，讨论课表',
    introductions: [{ studentId: reader.id, name: reader.name }], lines: ['我叫' + reader.name + '。', '你明天几点上课？'] })
  const dream = await dream_consolidate({ persona: writer, day: 1, memory, relationships })
  assert.ok(dream.summary.startsWith('我') && dream.summary.includes(reader.name))
  assert.ok(dream.fuzzyHighlights.length >= 2 && dream.fuzzyHighlights.length <= 4)
  assert.ok(!dream.summary.includes('你明天几点上课'))
  assert.deepEqual(memory.get(writer.id).todaySchedule, [])
})

test('a student awake at midnight reflects on the archived day in their next sleep, leaving current logs intact', async t => {
  const state = dir(t)
  const memory = new MemoryStore(state)
  const relationships = new RelationshipStore(defaultPersonas, state)
  const first = step('idle', writer.dorm, 80, 2, { slots: 2 })
  const future = step('idle', writer.dorm, 87, 1, { slots: 1 })
  memory.syncSchedule(writer.id, 1, [first, future], 1, false)
  assert.deepEqual(memory.get(writer.id).todaySchedule.map(s => s.status), ['completed', 'planned'])
  const input = { persona: writer, memory, relationships, day: 1 }
  const record = { day: 1, tick: 120, locale: plaza, peerIds: [reader.id], summary: '一起聊社团', lines: ['读书社几点集合？'] }
  memory.recordDialogue(writer.id, record)
  memory.archiveDay(writer.id, 1)
  assert.deepEqual(memory.pendingDreamDays(writer.id), [1])
  assert.deepEqual(memory.get(writer.id).dreamSummaries, [])
  memory.recordDialogue(writer.id, { ...record, day: 2, tick: 2, summary: '新一天的事' })
  await dream_consolidate(input)
  await dream_consolidate(input)
  assert.deepEqual(memory.pendingDreamDays(writer.id), [])
  assert.equal(memory.get(writer.id).dialogueMemories[0].summary, '新一天的事')
  assert.equal(memory.get(writer.id).dreamSummaries.length, 1)
  const firstDayId = relationships.getRelationships(writer.id)[reader.id].history[0].dayId
  memory.resetDay(writer.id, 1)
  assert.equal(memory.get(writer.id).dreamSummaries.length, 0)
  assert.equal(memory.get(writer.id).archivedDays.length, 0)
  memory.recordDialogue(writer.id, { ...record, summary: '重开后去操场' })
  await dream_consolidate(input)
  const history = relationships.getRelationships(writer.id)[reader.id].history
  assert.notEqual(history.at(-1)!.dayId, firstDayId)
  assert.equal(history.at(-1)!.note, '重开后去操场')
})
