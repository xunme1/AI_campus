import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const studio = /event[-_\s]?studio|事件工坊|事件工作室|\/__dev\/events|studio-stage-controls/i
for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  const path = join(entry.parentPath, entry.name)
  if (studio.test(path.slice(dist.length)) || studio.test(await readFile(path, 'utf8'))) {
    throw new Error('Development Event Studio marker in ' + path.slice(dist.length))
  }
}
console.log('Production bundle checked: zero Event Studio markers.')
