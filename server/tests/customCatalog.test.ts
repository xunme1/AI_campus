import assert from 'node:assert/strict'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventRegistry } from '../../src/events'
import { watchCustomCatalog } from '../customCatalog'

async function until(check: () => boolean) {
  const deadline = Date.now() + 5000
  while (!check() && Date.now() < deadline) await delay(20)
  assert.ok(check(), 'the running registry should observe the atomic catalog save')
}

test('the live kernel registers new custom IDs atomically and retains the original executable definitions', async t => {
  const dir = await mkdtemp(fileURLToPath(new URL('../../.test-stage3-catalog-', import.meta.url)))
  const file = pathToFileURL(dir + '/custom.ts')
  const registry = new EventRegistry()
  const errors: unknown[] = []
  let stop = () => {}
  t.after(async () => { stop(); await rm(dir, { force: true, recursive: true }) })
  async function save(entries: [string, string, number][]) {
    const source = `
      import { defineEvent } from '../src/events/registry.ts'
      const entries: [string, string, number][] = ${JSON.stringify(entries)}
      export const customEvents = entries.map(([id, name, slots]) => defineEvent({
        id, name, category: 'social', description: name, interruptible: false,
        scope: { kind: 'locales', locales: ['indoor_library'], minParticipants: 2, maxParticipants: 2 },
        timing: { kind: 'fixed', slots },
        visual: { verb: '阅读', visualNotes: name },
        handlers: { onStart: ctx => ctx.emitBubble(name) },
      }))
    `
    const tmp = dir + '/custom.tmp'
    await writeFile(tmp, source)
    await rename(tmp, file)
  }
  await save([['live_reading', '初版读书会', 2], ['old_event', '已有约定', 1]])
  stop = watchCustomCatalog(file, registry, error => errors.push(error))
  await until(() => !!registry.get('live_reading'))
  const existing = registry.get('live_reading')!
  const old = registry.get('old_event')

  await save([['live_reading', '新版读书会', 3], ['new_meeting', '新同学见面', 2], ['invalid_event', '帧数错误', 0]])
  await until(() => errors.length > 0)
  assert.equal(registry.get('new_meeting'), undefined)
  assert.equal(registry.get('live_reading'), existing)

  await save([['live_reading', '新版读书会', 3], ['new_meeting', '新同学见面', 2]])
  await until(() => registry.listPairActivities().some(e => e.id === 'new_meeting'))
  assert.equal(registry.get('old_event'), old)
  assert.equal(registry.get('live_reading'), existing)
  assert.equal(existing.name, '初版读书会')
  assert.deepEqual(existing.timing, { kind: 'fixed', slots: 2 })
  assert.equal(typeof registry.get('new_meeting')!.handlers?.onStart, 'function')
})
