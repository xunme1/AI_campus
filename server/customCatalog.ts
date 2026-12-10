import { createHash } from 'node:crypto'
import { unwatchFile, watchFile } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { campusEventRegistry, EventRegistry, type EventDefinition } from '../src/events'

/** Load new IDs from the same trusted source module as startup. Revisions and removals
 * take effect at restart so a running action keeps its original timing and handlers. */
export function watchCustomCatalog(file = new URL('../src/events/catalog/custom.ts', import.meta.url),
    registry = campusEventRegistry, onError: (error: unknown) => void = error => console.error('无法更新自定义事件目录', error)) {
  let closed = false
  let pending = Promise.resolve()
  async function refresh() {
    if (closed) return
    const url = new URL(file)
    url.searchParams.set('version', createHash('sha256').update(await readFile(file)).digest('hex'))
    const { customEvents } = await import(url.href) as { customEvents: EventDefinition[] }
    if (closed) return
    const checked = new EventRegistry().registerAll(customEvents)
    registry.registerAll(checked.listAll().filter(event => !registry.get(event.id)))
  }
  function enqueue() {
    pending = pending.then(refresh).catch(onError)
  }
  // Poll the path, not its inode: the editor saves with an atomic rename.
  watchFile(file, { persistent: false, interval: 350 }, enqueue)
  enqueue()
  return () => {
    closed = true
    unwatchFile(file, enqueue)
  }
}
