import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CampusRoutes, type CampusTopology, type Point } from '../../src/campusRoutes'
import { createCampusEventRegistry, defineEvent, type EventCheckContext } from '../../src/events'
import { settleStudents } from '../../src/shared/studentPlaces'
import { campusStudents } from '../../src/shared/students'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const library = 'indoor_library'
const custom = defineEvent({
  id: 'book_exchange', name: '交换读书笔记', category: 'solo', description: '交换笔记，互相推荐书目。',
  scope: { kind: 'locales', locales: [library], minParticipants: 2, maxParticipants: 2, props: ['reading_table'] },
  timing: { kind: 'fixed', slots: 2 }, interruptible: false,
  visual: { verb: '阅读', visualNotes: '在相邻的阅览桌交换笔记。' }, status: 'ready',
})

test('pair activity discovery follows fresh registrations, local scopes and categories', () => {
  const registry = createCampusEventRegistry()
  registry.register(custom)
  registry.register({ ...custom, id: 'outdoor_meet', category: 'group', scope: { kind: 'locales', locales: ['outdoor_*'] } })
  registry.register({ ...custom, id: 'global_meet', category: 'group', scope: { kind: 'global' } })
  const ids = registry.listPairActivities().map(event => event.id)
  for (const id of ['dine_together', 'cafe_hangout', 'study_together', 'exercise_or_walk_together']) {
    assert.ok(ids.includes(id))
    const event = registry.get(id)!
    assert.equal(event.status, 'ready')
    assert.ok(event.scope.kind === 'locales' && event.scope.minParticipants === 2 && event.scope.maxParticipants === 2)
    assert.equal(event.parameters?.appointment_id.type, 'string')
    assert.equal(event.parameters?.partner_id.type, 'string')
  }
  assert.ok(ids.includes('book_exchange') && ids.includes('outdoor_meet'))
  assert.ok(['initiate_chat', 'propose_social_event', 'study_in_library', 'global_meet'].every(id => !ids.includes(id)))
})

test('the event call validates the two-slot library chat budget independently of encounter decisions', () => {
  const registry = createCampusEventRegistry()
  const ctx: EventCheckContext = { agentId: 'a', agentName: '学生', locale: library, tick: 20, weather: 'clear',
    hunger: 20, energy: 70, availablePropIds: [], nearbyAgentIds: ['b'] }
  const args = { target_id: 'b', opening_line: '找到了什么好看的书？', slots: 2, max_slots: 2 }
  assert.equal(registry.validateCall('initiate_chat', ctx, args).ok, true)
  assert.equal(registry.validateCall('initiate_chat', ctx, { ...args, max_slots: 3 }).ok, false)
  assert.equal(registry.validateCall('initiate_chat', { ...ctx, locale: 'indoor_teaching_building' }, { ...args, slots: 4, max_slots: 4 }).ok, true)
})

test('new activities can claim the nearest free pair by declared props or visual anchor, preserving other occupants', () => {
  const graph = new CampusRoutes(topology)
  const seats = graph.locales.get(library)!.props.filter(p => p.id.startsWith('reading_table'))
  const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
  const anchorOnly = { ...custom, scope: { kind: 'locales' as const, locales: [library] }, visual: { ...custom.visual, propAnchor: 'reading_table' } }
  for (const event of [custom, anchorOnly]) {
    const [a, b, peer, newcomer] = campusStudents(graph)
    const roster = [peer, a, b, newcomer]
    for (const person of roster) person.locale = library
    peer.seatPropId = seats[2].id
    a.seatPropId = seats[0].id
    b.seatPropId = seats[5].id
    a.appointmentId = b.appointmentId = 'afternoon'
    settleStudents(graph, roster, () => event)
    assert.equal(peer.seatPropId, seats[2].id)
    assert.equal(new Set(roster.map(p => p.seatPropId)).size, 4)
    const free = seats.filter(p => p.id !== peer.seatPropId)
    const distances = free.flatMap((s, i) => free.slice(i + 1).map(t => distance(s.position!, t.position!)))
    assert.equal(distance(a.position, b.position), Math.min(...distances))
    const reservations = roster.map(p => p.seatPropId)
    settleStudents(graph, [...roster].reverse(), () => event)
    assert.deepEqual(roster.map(p => p.seatPropId), reservations)
  }
})

test('standing partners get neighboring floor positions without shifting other students', () => {
  const graph = new CampusRoutes(topology)
  const roster = campusStudents(graph)
  const event = createCampusEventRegistry().get('exercise_or_walk_together')!
  for (const person of roster) person.locale = 'outdoor_mirror_lake'
  settleStudents(graph, roster, () => event)
  const positions = roster.slice(1, 5).map(s => [...s.position])
  const a = roster[0], b = roster[5]
  a.appointmentId = b.appointmentId = 'evening-walk'
  settleStudents(graph, roster, () => event)
  assert.equal(Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]), 48)
  assert.equal(new Set(roster.map(s => s.position.join(','))).size, roster.length)
  assert.deepEqual(roster.slice(1, 5).map(s => s.position), positions)
})
