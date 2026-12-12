import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { CampusSimulationEngine, type EngineOptions } from '../engine'
import { handleCampusRequest } from '../index'

const simulation = { sparse: true, env: {}, startTick: 0, rng: () => 1 }
async function fixture(t: TestContext, options: EngineOptions = {}) {
  const engine = await CampusSimulationEngine.create({ ...simulation, ...options })
  t.after(() => engine.dispose())
  return engine
}
function dir(t: TestContext) {
  const stateDir = mkdtempSync(join(tmpdir(), 'campus-auto-pause-'))
  t.after(() => rmSync(stateDir, { force: true, recursive: true }))
  return stateDir
}

function set(engine: CampusSimulationEngine, target: unknown, play?: unknown, expectedRecordingId?: unknown) {
  return handleCampusRequest(engine, new Request('http://localhost/api/world/auto-pause', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target, play, expectedRecordingId }),
  }))
}

test('a campus countdown survives speed changes and pauses at precisely midnight without an open viewer', async t => {
  const engine = await fixture(t, { startTick: 142, msPerTick: 50 })
  const response = await set(engine, { kind: 'duration', ticks: 2 }, true, engine.recordings.active!.id)
  assert.equal(response.status, 200)
  assert.equal(engine.meta.running, true)
  assert.deepEqual(engine.meta.autoPause, { kind: 'campus', day: 2, tickInDay: 0 })
  await engine.dispatch({ type: 'set_speed', speed: 5 })
  for (let i = 0; i < 200 && engine.meta.running; ++i) await sleep(10)
  await sleep(50)
  assert.equal(engine.meta.running, false)
  assert.equal(engine.meta.pausedAtTarget, true)
  assert.equal(engine.meta.day, 2)
  assert.equal(engine.meta.tickInDay, 0)
  assert.equal(engine.meta.autoPause, undefined)
  const saved = engine.exportRecording(engine.recordings.active!.id)
  assert.equal(saved.endDay, 2)
  assert.equal(saved.endTick, 0)
  assert.equal(engine.recordings.get(saved.id).frames.at(-1)!.students.length, 6)
  await engine.stepTick()
  assert.equal(engine.meta.tickInDay, 1)
  assert.equal(engine.meta.pausedAtTarget, undefined)
})

test('manual pause, restart and reconnect retain a campus deadline, and reaching it stays paused after reboot', async t => {
  const options = { stateDir: dir(t), msPerTick: 100000 }
  const first = await fixture(t, options)
  const target = { kind: 'campus', day: 1, tickInDay: 2 } as const
  await first.setAutoPause(target, true)
  await first.stepTick()
  await first.pause()
  first.dispose()
  const second = await fixture(t, options)
  await second.playOnFirstConnection()
  assert.equal(second.meta.running, false)
  assert.deepEqual(second.meta.autoPause, target)
  await second.play()
  await second.stepTick()
  assert.equal(second.meta.running, false)
  assert.equal(second.meta.autoPause, undefined)
  second.dispose()
  const third = await fixture(t, options)
  await third.playOnFirstConnection()
  assert.equal(third.meta.running, false)
  assert.equal(third.meta.pausedAtTarget, true)
  await third.play()
  assert.equal(third.meta.running, true)
  assert.equal(third.meta.pausedAtTarget, undefined)
})

test('bad inputs and stale pages do not start or overwrite a run, clearing and resetting disarm the deadline', async t => {
  const engine = await fixture(t, { startTick: 45 })
  const id = engine.recordings.active!.id
  assert.equal((await set(engine, { kind: 'duration', ticks: 144 })).status, 200)
  const expected = { kind: 'campus', day: 2, tickInDay: 45 }
  assert.deepEqual(engine.meta.autoPause, expected)
  for (const request of [null, {}, { kind: 'duration', ticks: 0 }, { kind: 'duration', ticks: 1.5 },
    { kind: 'campus', day: 1, tickInDay: 45 }, { kind: 'campus', day: 1, tickInDay: 44 },
    { kind: 'campus', day: 2, tickInDay: 144 }, { kind: 'campus', day: 0, tickInDay: 99 },
    { kind: 'clock', minutes: -3 }, { kind: 'clock', minutes: '20' }, { kind: 'clock', minutes: 1e24 }]) {
    assert.equal((await set(engine, request, true)).status, 400)
    assert.deepEqual(engine.meta.autoPause, expected)
    assert.equal(engine.meta.running, false)
  }
  assert.equal((await set(engine, { kind: 'clear' }, true)).status, 200)
  assert.equal(engine.meta.autoPause, undefined)
  assert.equal(engine.meta.running, false)
  await engine.setAutoPause({ kind: 'clock', minutes: 5 })
  await engine.resetWorld()
  assert.equal(engine.meta.autoPause, undefined)
  assert.equal(engine.meta.pausedAtTarget, undefined)
  assert.equal((await set(engine, { kind: 'duration', ticks: 1 }, true, id)).status, 409)
  assert.equal(engine.meta.running, false)
})

test('a wall clock deadline expiring while offline prevents the first reconnect from restarting models', async t => {
  const options = { stateDir: dir(t), msPerTick: 100000 }
  const first = await fixture(t, options)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await first.setAutoPause({ kind: 'clock', minutes: 2 }, true)
  assert.deepEqual(first.meta.autoPause, { kind: 'clock', deadlineMs: now + 120_000 })
  first.dispose()
  t.mock.method(Date, 'now', () => now + 121_000)
  const second = await fixture(t, options)
  await second.playOnFirstConnection()
  assert.equal(second.meta.running, false)
  assert.equal(second.meta.pausedAtTarget, true)
  assert.equal(second.meta.tickInDay, 0)
})

test('a wall clock timeout during a slow plan completes the active frame and starts no further tick', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let calls = 0
  const engine = await fixture(t, { startTick: 41, msPerTick: 100000, env: {
    LLM_BASE_URL: 'http://127.0.0.1:12345/v1', LLM_MODEL: 'mock',
  }, fetchImpl: async () => {
    calls++
    now += 61_000
    return Response.json({}, { status: 503 })
  } })
  assert.equal(calls, 0)
  await engine.setAutoPause({ kind: 'clock', minutes: 1 }, true)
  await engine.stepTick()
  assert.ok(calls > 0)
  assert.equal(engine.meta.running, false)
  assert.equal(engine.meta.pausedAtTarget, true)
  assert.equal(engine.recordings.active?.endTick, 42)
  await sleep(20)
  assert.equal(engine.meta.tickInDay, 42)
})
