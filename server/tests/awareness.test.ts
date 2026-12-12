import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultPersonas } from '../../src/shared/students'
import { dream_consolidate } from '../dream'
import { CampusSimulationEngine } from '../engine'
import type { SparsePlannerPort } from '../llm/planner'
import { MemoryStore } from '../memoryStore'
import { RelationshipStore } from '../relationships'
import { ScheduleCursor } from '../validator'

const [a, b] = defaultPersonas
const library = 'indoor_library'

test('a missed class stays in the dream prompt without teaching its topic', async () => {
  const memory = new MemoryStore(null)
  memory.recordEnvironment(a.id, { day: 1, tick: 60, locale: a.dorm, eventId: 'class_attendance',
    summary: '校园田野笔记（把观察和推测分开写）：未出席。',
    details: { courseName: '校园田野笔记', topic: '把观察和推测分开写', status: 'skipped' } })
  let prompt = ''
  await dream_consolidate({ persona: a, day: 1, memory, relationships: new RelationshipStore(defaultPersonas, null),
    client: { async complete(_, { messages }) {
      prompt = messages.map(m => m.content).join('\n')
      return { calls: [], assistant: { role: 'assistant', content: null }, json: null }
    } } })
  assert.match(prompt, /校园田野笔记.*未出席/)
  assert.doesNotMatch(prompt, /把观察和推测分开写/)
})

test('offline dreams remember the conversation without inventing an introduction', async () => {
  const memory = new MemoryStore(null)
  memory.recordDialogue(a.id, { day: 1, tick: 60, locale: library, peerIds: [b.id],
    summary: '在图书馆和一位同学聊到座位', lines: ['同学，这里有人吗？', '没有。'] })
  const dream = await dream_consolidate({ persona: a, day: 1, memory, relationships: new RelationshipStore(defaultPersonas, null) })
  assert.match(dream.summary, /同学/)
  assert.ok(![dream.summary, ...dream.fuzzyHighlights].some(s => s.includes(b.name)))
})

test('a failed scheduled approach cannot be replanned and silently completed in the same slot', async t => {
  const plan: SparsePlannerPort['planGap'] = async (input, execute) => {
    const cursor = new ScheduleCursor(input)
    if (input.currLocale !== library) cursor.moveTo(library)
    else if (input.student.id === a.id) cursor.append('initiate_chat',
      { slots: 1, max_slots: 1, target_id: b.id, opening_line: '旁边有人吗？' })
    else cursor.append('idle', { slots: 3, reason: '休息一下' })
    const result = execute('plan_schedule_segment', { steps: cursor.steps })
    return { attempts: 1, errors: result.ok ? [] : [result.message] }
  }
  const engine = await CampusSimulationEngine.create({ planner: { planWakeUp: plan, planGap: plan },
    env: {}, rng: () => 1, startTick: 45 })
  t.after(() => engine.dispose())
  while (engine.meta.tickInDay < 49) await engine.stepTick()
  const student = engine.students[0]
  assert.ok(student.decisionLog?.some(d => d.trigger === 'scheduled' && d.peerId === b.id))
  assert.deepEqual(engine.getStudentMemory(a.id).todaySchedule.filter(s => s.eventId === 'initiate_chat')
    .map(s => s.status), ['cancelled'])
  assert.ok(!student.actionHistory.some(s => s.eventId === 'initiate_chat'))
})

test('an unavailable manual encounter records the reason only for the selected student, including replay', async t => {
  const engine = await CampusSimulationEngine.create({ sparse: true, startTick: 0, env: {} })
  t.after(() => engine.dispose())
  const { id } = await engine.startRecording()
  const result = await engine.triggerEncounter(b.id)
  assert.equal(result.status, 'unavailable')
  assert.match(result.message, /睡觉/)
  await engine.stopRecording()
  for (const frame of [engine.snapshot(), engine.recordings.get(id).frames.at(-1)!]) {
    const records = frame.students.flatMap(s => (s.decisionLog ?? []).filter(d => d.trigger === 'manual')
      .map(d => [s.id, d.reason]))
    assert.deepEqual(records, [[b.id, result.message]])
  }
})
