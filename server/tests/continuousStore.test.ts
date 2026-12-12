import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { RecordedTickFrame } from '../../src/shared/recordingContracts'
import { defaultPersonas } from '../../src/shared/students'
import { RecordingStore } from '../recordingStore'
import { RelationshipStore } from '../relationships'

function temporaryDirectory(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'campus-continuous-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function frame(): RecordedTickFrame {
  const roster = defaultPersonas.slice(0, 2)
  const relationships = new RelationshipStore(roster, null).all()
  const students: RecordedTickFrame['students'] = roster.map(({ id, name, gender, major, dorm, look }) => ({
    id, name, gender, major, dorm, look, locale: dorm, position: [0, 0], route: [], verb: '歇脚', status: '休息中',
    hunger: 25, energy: 80, schedule: [], activeStepIndex: -1, actionHistory: [], validationAttempts: 0, lastValidationErrors: [],
  }))
  return { index: 0, day: 1, tickInDay: 0, weather: 'clear', students, walks: [], appointments: [], activeChats: [], chatLinesInSlot: [],
    memories: Object.fromEntries(students.map(s => [s.id, { day: 1, dayId: s.id, todaySchedule: [], environmentMemories: [],
      dialogueMemories: [], dreamSummaries: [], relationships: relationships[s.id] }])),
    relationships,
    bulletinBoards: { plaza_bulletin_board: [], lecture_bulletin: [] } }
}

test('restart resumes a UTF-8 draft and snapshots preserve their own frames and markers', t => {
  const dir = temporaryDirectory(t)
  const first = frame()
  const [a, b] = first.students
  const key = 'recording-test-credential-9182'
  const store = new RecordingStore(dir, 'map', () => [key])
  const live = store.start('图书馆 🎬', {}, first, undefined, true)
  assert.equal(live.temporary, true)
  const chat = { id: 'session', initiatorId: a.id, responderId: b.id, locale: 'indoor_library',
    day: 1, startTick: 1, maxRounds: 2, maxSlots: 1, roundsCompleted: 1 }
  store.capture({ ...first, tickInDay: 1, activeChats: [chat] })
  const saved = store.archiveCurrent(live.id, '图书馆 ' + key)
  assert.notEqual(saved.id, live.id)
  assert.equal(saved.temporary, undefined)
  assert.equal(saved.status, 'saved')
  assert.ok(!saved.title.includes(key))
  assert.equal(store.active?.id, live.id)
  assert.equal(store.archiveCurrent(live.id).id, saved.id)
  store.rename(saved.id, '已归档的前半段')
  const snapshot = store.getCompact(saved.id)
  assert.ok(!('archiveOf' in snapshot))
  assert.deepEqual(snapshot.frames, store.getCompact(live.id).frames)

  const resumed = new RecordingStore(dir, 'map', () => [key], live.id)
  assert.deepEqual(resumed.active, store.active)
  assert.equal(resumed.archiveCurrent(live.id).id, saved.id)
  resumed.capture({ ...first, tickInDay: 1, slotFraction: .5, activeChats: [chat] })
  const end = structuredClone(first)
  end.memories[a.id].dialogueMemories.push({ id: chat.id, day: 1, tick: 1, locale: chat.locale,
    peerIds: [b.id], summary: '同学在这里复习。', lines: ['你也来复习吗？', '嗯。'] })
  resumed.capture({ ...end, tickInDay: 2 })
  const later = resumed.archiveCurrent(live.id)
  assert.notEqual(later.id, saved.id)
  assert.equal(later.chatCount, 1)
  assert.equal(later.markerCount, 2)
  assert.deepEqual(resumed.get(later.id).markers.map(m => m.frameIndex), [1, 3])
  assert.deepEqual(resumed.get(later.id).frames.map(f => [f.index, f.tickInDay, f.slotFraction]),
    [[0, 0, undefined], [1, 1, undefined], [2, 1, .5], [3, 2, undefined]])
  assert.deepEqual(resumed.getCompact(saved.id), snapshot)
  resumed.discardTemporary(live.id)
  assert.equal(resumed.active, undefined)
  assert.deepEqual(readdirSync(dir).sort(), [saved.id + '.json', later.id + '.json'].sort())
  assert.deepEqual(new RecordingStore(dir, 'map').getCompact(saved.id), snapshot)
})

test('a reset interrupted before cleanup can discard only the original matching draft', t => {
  const dir = temporaryDirectory(t)
  const store = new RecordingStore(dir, 'map')
  const live = store.start(undefined, {}, frame(), undefined, true)
  const path = join(dir, live.id + '.json')
  const before = readFileSync(path)
  const unrelated = new RecordingStore(dir, 'other-map', undefined, live.id)
  assert.equal(unrelated.active, undefined)
  unrelated.discardTemporary(live.id)
  assert.deepEqual(readFileSync(path), before)
  const restarted = new RecordingStore(dir, 'map')
  assert.deepEqual(restarted.list(), [])
  const forged = restarted.importRecording({ ...store.getCompact(live.id), archiveOf: live.id, temporary: true })
  assert.notEqual(forged.id, live.id)
  assert.equal(forged.temporary, undefined)
  assert.equal(forged.status, 'saved')
  assert.ok(!('archiveOf' in restarted.getCompact(forged.id)))
  const resumed = new RecordingStore(dir, 'map', undefined, live.id)
  const real = resumed.archiveCurrent(live.id)
  assert.notEqual(real.id, forged.id)
  restarted.discardTemporary('../' + live.id)
  restarted.discardTemporary(forged.id)
  restarted.discardTemporary(real.id)
  assert.deepEqual(readFileSync(path), before)
  restarted.discardTemporary(live.id)
  restarted.discardTemporary(live.id)
  assert.equal(existsSync(path), false)
  assert.equal(new RecordingStore(dir, 'map', undefined, live.id).list().length, 2)
})

test('in-memory exports survive deletion of the live draft and stale requests never export the next run', () => {
  const store = new RecordingStore(null, 'map')
  const first = frame()
  const live = store.start('起点', {}, first, undefined, true)
  assert.throws(() => store.archiveCurrent(randomUUID()), { status: 409 })
  const copy = store.archiveCurrent(live.id)
  store.delete(copy.id)
  const replacement = store.archiveCurrent(live.id)
  assert.notEqual(replacement.id, copy.id)
  const titled = store.archiveCurrent(live.id, '另存的副本')
  assert.equal(titled.title, '另存的副本')
  assert.notEqual(titled.id, replacement.id)
  assert.equal(store.archiveCurrent(live.id, '另存的副本').id, titled.id)
  assert.equal(store.get(replacement.id).title, '起点')
  store.capture({ ...first, tickInDay: 1 })
  store.discardTemporary(live.id)
  const next = store.start('重置', {}, first, undefined, true)
  assert.throws(() => store.archiveCurrent(live.id), { status: 409 })
  store.discardTemporary(live.id)
  assert.equal(store.active?.id, next.id)
  assert.equal(store.get(replacement.id).frames.length, 1)
  const stopped = store.stop()
  assert.equal(stopped.temporary, undefined)
  store.discardTemporary(stopped.id)
  assert.equal(store.get(stopped.id).status, 'saved')
})

test('moving a live draft out of the library does not block a reset', t => {
  const dir = temporaryDirectory(t)
  const store = new RecordingStore(dir, 'map')
  const live = store.start('旧世界', {}, frame(), undefined, true)
  const moved = join(dir, 'moved')
  renameSync(join(dir, live.id + '.json'), moved)
  store.discardTemporary(live.id)
  assert.deepEqual(store.list(), [])
  const next = store.start('新世界', {}, frame(), undefined, true)
  assert.equal(store.active?.id, next.id)
  assert.ok(existsSync(moved))
})
