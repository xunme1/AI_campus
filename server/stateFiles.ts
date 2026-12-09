import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_STATE_DIR = fileURLToPath(new URL('../.local/world_state/', import.meta.url))

/** A null directory keeps an engine and all of its stores entirely in memory. */
export function readState<T>(dir: string | null, file: string): T | undefined {
  if (dir === null) return
  try {
    return JSON.parse(readFileSync(join(dir, file), 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw new Error(`无法读取校园存档 ${file}`)
  }
}

export function writeState(dir: string | null, file: string, value: unknown) {
  if (dir === null) return
  const path = join(dir, file)
  mkdirSync(dirname(path), { recursive: true })
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}
