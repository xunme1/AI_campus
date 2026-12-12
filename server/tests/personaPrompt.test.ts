import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { CampusTopology } from '../../src/campusRoutes'
import { defaultPersonas } from '../../src/shared/students'
import {
  buildChatTurnPrompt, buildDreamPrompts, buildPlanningPrompt, buildStudentSystemPrompt,
  openWindowReminder, type PlanningInput,
} from '../llm/prompts'
import type { Relationship } from '../relationships'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const [persona, peer, stranger] = defaultPersonas
const reputation = (id: string, memo: string): Relationship => ({
  targetId: id, targetName: '同学', familiarity: 8, affinity: 0, tag: '同学', memo, lastUpdatedDay: 1, history: [],
})

function example(): PlanningInput {
  return {
    day: 2, currTick: 79, currLocale: 'indoor_dining_hall', weather: 'clear', persona,
    student: { ...persona, hunger: 5, energy: 70 }, topology, relationships: {},
    schedule: [
      { startTick: 77, endTick: 79, slots: 2, locale: 'indoor_dining_hall', eventId: 'eat_at_canteen',
        args: { meal_note: '蘑菇意面' }, note: '希望今天有蘑菇意面' },
      { startTick: 87, endTick: 91, slots: 4, locale: 'indoor_library', eventId: 'study_in_library',
        args: { topic: '剖面' }, note: '把教室剖面画完' },
    ],
    immediateState: '刚吃完土豆牛腩饭。', nearbyAgentIds: [peer.id],
    memory: { todaySchedule: [], environmentMemories: [], dialogueMemories: [], dreamSummaries: [] },
    world: { timetable: [], bulletinBoards: { plaza_bulletin_board: [], lecture_bulletin: [] },
      dailyMenu: { breakfast: [], lunch: ['还没看过的菜'], dinner: [] }, libraryBooks: [] },
  }
}

test('planning and correction keep future commitments without reintroducing expired wishes', () => {
  const input = example()
  const planning = buildPlanningPrompt(input)
  for (const prompt of [planning, openWindowReminder(input)]) {
    assert.doesNotMatch(prompt, /蘑菇意面|还没看过的菜/)
    assert.match(prompt, /把教室剖面画完/)
  }
  assert.match(planning, /刚吃完土豆牛腩饭/)
  assert.match(planning, /具体菜名才填 meal_note/)
  assert.match(planning, /刚聊过、忙碌或婉拒/)
  assert.equal(input.schedule[0].note, '希望今天有蘑菇意面')
})

test('a first encounter may finish with a relevant verified or secondhand fact, without disclosing speaker labels', () => {
  const turn = {
    selfId: persona.id, peerName: '这位同学', count: 0, activity: '散步', readiness: '可以短聊几句',
    memories: [], placeName: '广场', day: 2, tick: 79, relationship: reputation(peer.id, '私人印象'),
    round: 1, maxRounds: 1, invitations: [], appointments: [], earliestStarts: {},
    lines: [{ speakerId: peer.id, speakerName: peer.name, text: '最近有新海报吗？', round: 0, tick: 79 }],
  }
  const prompt = buildChatTurnPrompt({ ...turn, facts: [
    { id: 'post-1', title: '借书活动', status: 'heard' },
    { id: 'post-2', title: '社团季', status: 'verified' },
  ] })
  assert.match(prompt, /最后一轮/)
  assert.match(prompt, /share_information/)
  assert.match(prompt, /post-1 · 听说 · 借书活动/)
  assert.match(prompt, /post-2 · 已核实 · 社团季/)
  for (const value of [peer.name, peer.major, '私人印象', 'propose_appointment', '请自然收尾道别']) {
    assert.ok(!prompt.includes(value))
  }
  assert.doesNotMatch(buildChatTurnPrompt({ ...turn, facts: [] }), /share_information|借书活动/)
})

test('each task preserves the edited persona but dreams review only actual conversation partners', () => {
  const input = example()
  input.persona = { ...persona, customNotes: '今天带了支炭笔' }
  input.relationships = { [peer.id]: reputation(peer.id, '答得很耐心'), [stranger.id]: reputation(stranger.id, '旧印象') }
  input.memory.dialogueMemories.push({ id: 'dialogue', day: 2, tick: 78, locale: input.currLocale,
    peerIds: [peer.id], summary: '聊了窗边空位', lines: ['这里有人吗？', '还空着。'] })
  const [system, user] = buildDreamPrompts(input)
  for (const prompt of [buildStudentSystemPrompt(input.persona), buildStudentSystemPrompt(input.persona, true), system.content]) {
    assert.ok(prompt)
    assert.ok(prompt.includes(input.persona.speakingStyle))
    assert.ok(prompt.includes('今天带了支炭笔'))
  }
  assert.match(system.content!, /relationshipUpdates/)
  assert.doesNotMatch(system.content!, /note|reason|日程备注/)
  assert.match(user.content!, /答得很耐心/)
  assert.doesNotMatch(user.content!, /旧印象/)
})
