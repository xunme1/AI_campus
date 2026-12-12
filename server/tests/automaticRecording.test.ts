import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { RecordingSummary } from '../../src/shared/recordingContracts'
import { CampusSimulationEngine, type EngineOptions } from '../engine'
import { handleCampusRequest } from '../index'

function campus(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'campus-auto-recording-'))
  const stateDir = join(root, 'state'), recordingsDir = join(root, 'recordings')
  const clockFile = join(stateDir, 'clock.json')
  const engines: CampusSimulationEngine[] = []
  t.after(() => {
    engines.forEach(engine => engine.dispose())
    rmSync(root, { recursive: true, force: true })
  })
  return {
    async start(options: EngineOptions = {}) {
      const engine = await CampusSimulationEngine.create({ sparse: true, startTick: 0, rng: () => 1, ...options,
        stateDir, recordingsDir, env: {}, fetchImpl: async () => { throw new Error('Unexpected network call') } })
      engines.push(engine)
      return engine
    },
    clock: () => JSON.parse(readFileSync(clockFile, 'utf8')),
    restoreClock: (state: unknown) => writeFileSync(clockFile, JSON.stringify(state)),
    file: (id: string) => join(recordingsDir, id + '.json'),
    files: () => readdirSync(recordingsDir).sort(),
  }
}

async function api(engine: CampusSimulationEngine, path: string, body?: unknown, status = 200) {
  const response = await handleCampusRequest(engine, new Request('http://localhost/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin: 'http://localhost:5173', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }))
  const data = await response.json()
  assert.equal(response.status, status, data.error)
  return data
}

test('no viewer or start command is needed to export a stable prefix and continue across midnight and restart', async t => {
  const disk = campus(t)
  const engine = await disk.start({ startTick: 142 })
  const { activeRecordingId: id, recordings } = await api(engine, 'recordings')
  assert.equal(recordings.length, 1)
  assert.equal(id, disk.clock().temporaryRecordingId)
  assert.equal(engine.meta.recording?.temporary, true)
  assert.equal(engine.meta.recording?.frameCount, 1)
  await engine.stepTick()
  const saved: RecordingSummary = await api(engine, 'recordings/export', { id, title: '第一晚' })
  assert.notEqual(saved.id, id)
  assert.equal(saved.status, 'saved')
  assert.equal(saved.title, '第一晚')
  assert.equal(saved.frameCount, 2)
  const exported = await api(engine, 'recordings/' + saved.id + '?compact=1')
  assert.equal(exported.schemaVersion, 2)
  assert.equal(exported.temporary, undefined)
  assert.equal((await api(engine, 'recordings/export', { id })).id, saved.id)
  await engine.stepTick()
  assert.equal(engine.meta.day, 2)
  const before = engine.recordings.getCompact(id)
  assert.deepEqual(before.frames.map(f => [f.day, f.tickInDay]), [[1, 142], [1, 143], [1, 143], [2, 0]])
  assert.equal(before.frames[2].slotFraction, 1)
  assert.deepEqual(before.frames.slice(0, 2), exported.frames)
  engine.dispose()

  const resumed = await disk.start()
  assert.deepEqual(resumed.recordings.getCompact(id), before)
  assert.equal(resumed.meta.recording?.id, id)
  await resumed.stepTick()
  const second: RecordingSummary = await api(resumed, 'recordings/export', { id })
  assert.notEqual(second.id, saved.id)
  assert.equal(second.frameCount, before.frameCount + 1)
  assert.deepEqual(resumed.recordings.getCompact(saved.id), exported)
  const frames = resumed.recordings.get(second.id).frames
  assert.deepEqual(frames, resumed.recordings.get(id).frames)
  assert.equal(frames.at(-1)!.day, 2)
  assert.equal(frames.at(-1)!.tickInDay, 1)
})

test('reset keeps only explicit exports and imports, deletes the tail and rejects stale requests', async t => {
  const disk = campus(t)
  const engine = await disk.start()
  const id = engine.recordings.active!.id
  await engine.stepTick()
  const saved = await api(engine, 'recordings/export', { id })
  const original = readFileSync(disk.file(saved.id))
  const legacy = await api(engine, 'recordings/' + saved.id)
  assert.equal(legacy.schemaVersion, 1)
  delete legacy.kernelVersion
  const imported = await api(engine, 'recordings/import', { ...legacy, id, temporary: true })
  assert.equal(imported.status, 'saved')
  assert.notEqual(imported.id, id)
  assert.equal(imported.temporary, undefined)
  await engine.dispatch({ type: 'set_weather', weather: 'rain' })
  await engine.stepTick()
  assert.ok(engine.recordings.active!.frameCount > saved.frameCount)
  const reset = await api(engine, 'world/reset', { expectedRecordingId: id, startTick: 42 })
  const next = reset.activeRecordingId
  assert.ok(next && next !== id)
  assert.equal(reset.savedRecordingId, undefined)
  assert.equal(reset.meta.recording.temporary, true)
  assert.equal(reset.meta.recording.frameCount, 1)
  assert.equal(reset.meta.running, false)
  assert.equal(existsSync(disk.file(id)), false)
  await api(engine, 'recordings/' + id, undefined, 404)
  await api(engine, 'recordings/export', { id }, 409)
  await api(engine, 'world/reset', { expectedRecordingId: id }, 409)
  for (const body of [{}, { id: 3 }, { id: next, title: [] }]) await api(engine, 'recordings/export', body, 400)
  assert.equal(engine.recordings.active!.id, next)
  assert.equal(engine.meta.tickInDay, 42)
  assert.deepEqual(readFileSync(disk.file(saved.id)), original)
  assert.deepEqual(engine.recordings.get(imported.id).frames, legacy.frames)
  await engine.stepTick()
  const fresh = await api(engine, 'world/reset', { expectedRecordingId: next })
  assert.equal(existsSync(disk.file(next)), false)
  assert.deepEqual(disk.files(), [fresh.activeRecordingId, saved.id, imported.id].map(key => key + '.json').sort())
})

test('a legacy clock begins at its real saved tick and never fabricates earlier frames', async t => {
  const disk = campus(t)
  const legacy = await disk.start({ startTick: 49, automaticRecording: false })
  await legacy.stepTick()
  assert.equal(disk.clock().temporaryRecordingId, undefined)
  const steps = structuredClone(legacy.students.map(s => s.schedule))
  legacy.dispose()
  const upgraded = await disk.start()
  const live = upgraded.recordings.active!
  assert.equal(live.startTick, 50)
  assert.equal(live.frameCount, 1)
  const frame = upgraded.recordings.get(live.id).frames[0]
  assert.equal(frame.tickInDay, 50)
  assert.deepEqual(frame.students.map(s => s.schedule), steps)
  assert.equal(disk.clock().temporaryRecordingId, live.id)
})

for (const action of ['tick', 'same-tick weather change'] as const) {
  test('recovery fills exactly one committed but uncaptured ' + action, async t => {
    const disk = campus(t)
    const engine = await disk.start()
    const id = engine.recordings.active!.id
    const before = readFileSync(disk.file(id))
    if (action === 'tick') await engine.stepTick()
    else await engine.dispatch({ type: 'set_weather', weather: 'rain' })
    const after = engine.recordings.get(id).frames
    assert.equal(after.length, 2)
    assert.equal(after[1].tickInDay, action === 'tick' ? 1 : 0)
    assert.equal(after[1].weather, action === 'tick' ? 'clear' : 'rain')
    engine.dispose()
    // The checkpoint reached disk but the frame file is still one commit behind.
    writeFileSync(disk.file(id), before)
    const recovered = await disk.start()
    assert.equal(recovered.recordings.active!.frameCount, 2)
    assert.deepEqual(recovered.recordings.get(id).frames, after)
    recovered.dispose()
    // A normal restart at this same timestamp must not append a duplicate frame.
    assert.deepEqual((await disk.start()).recordings.get(id).frames, after)
  })
}

test('export while planning uses the last complete frame without waiting or committing the pending draft',
  { timeout: 5000 }, async t => {
    const disk = campus(t)
    let notify!: () => void, finish!: () => void
    const started = new Promise<void>(resolve => { notify = resolve })
    const pending = new Promise<void>(resolve => { finish = resolve })
    t.after(() => finish())
    const delayed = async () => {
      notify()
      await pending
      return { attempts: 1, errors: [] }
    }
    const engine = await disk.start({ planner: { planWakeUp: delayed, planGap: delayed } })
    const reset = await engine.resetWorld({ startTick: 60 })
    const id = reset.activeRecordingId!
    const advancing = engine.stepTick()
    await started
    assert.equal(engine.meta.barrierStatus, 'planning')
    const saved = await api(engine, 'recordings/export', { id })
    assert.equal(saved.frameCount, 1)
    assert.ok(engine.recordings.get(saved.id).frames[0].students.every(s => !s.schedule.length))
    finish()
    await advancing
    assert.ok(engine.recordings.active!.frameCount > saved.frameCount)
    assert.equal(engine.recordings.get(saved.id).frames.length, 1)
    assert.equal(engine.meta.tickInDay, 61)
  })

test('reset recovers if interrupted before draft cleanup or just after writing the new initial frame', async t => {
  const disk = campus(t)
  const engine = await disk.start()
  const id = engine.recordings.active!.id
  const saved = await api(engine, 'recordings/export', { id })
  await engine.stepTick()
  t.mock.method(engine.recordings, 'discardTemporary', () => { throw new Error('simulated interruption') })
  await assert.rejects(engine.resetWorld({ expectedRecordingId: id, startTick: 51 }), /simulated interruption/)
  const intent = disk.clock()
  assert.equal(intent.discardTemporaryId, id)
  assert.equal(intent.recording.temporary, true)
  assert.ok(existsSync(disk.file(id)))
  engine.dispose()

  const recovered = await disk.start()
  assert.equal(recovered.meta.tickInDay, 51)
  assert.equal(recovered.waitingForFirstPlay, true)
  assert.equal(existsSync(disk.file(id)), false)
  const live = recovered.recordings.active!
  assert.equal(live.id, intent.recording.id)
  assert.equal(live.frameCount, 1)
  const newClock = disk.clock()
  recovered.dispose()
  delete newClock.temporaryRecordingId
  newClock.pendingRecording = intent.recording
  disk.restoreClock(newClock)
  const restarted = await disk.start()
  assert.deepEqual(restarted.recordings.active, live)
  assert.equal(disk.clock().temporaryRecordingId, live.id)
  assert.equal(disk.clock().pendingRecording, undefined)
  assert.deepEqual(disk.files(), [saved.id + '.json', live.id + '.json'].sort())
})
