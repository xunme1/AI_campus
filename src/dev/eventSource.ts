import type { EventDefinition } from '../events/types'
import type { PoseKind } from '../renderer/hd2d/villagerPose'

export const POSE_KINDS = [
  'stand', 'eat', 'drink', 'read', 'write', 'tend', 'medic', 'craft',
  'cook', 'wash', 'carry', 'buy', 'rest', 'sleep', 'play', 'water',
  'post', 'gaze', 'knit', 'busy', 'belly', 'cover', 'sitGround', 'lie',
  'drawing', 'piano', 'gaming', 'sport',
] as const satisfies readonly PoseKind[]

/** Render the same expression in the inspector, clipboard and editable TypeScript catalog. */
export function formatEventSource(event: EventDefinition<any>): string {
  return `defineEvent(${formatValue(event, 0)})`
}

function formatValue(value: unknown, depth: number): string {
  if (typeof value === 'function') {
    const source = value.toString()
    // Object methods need a function expression when they follow a property name and colon.
    const method = /^(async\s+)?([a-zA-Z_$][\w$]*)\s*\(/.exec(source)
    return method && method[2] !== 'function' && method[2] !== 'async'
      ? source.replace(method[0], (method[1] ?? '') + 'function ' + method[2] + '(')
      : source
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => formatValue(entry, depth)).join(', ')}]`
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
  if (!entries.length) return '{}'
  const indent = '  '.repeat(depth + 1)
  const fields = entries.map(([key, entry]) => {
    const name = /^[a-zA-Z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)
    return `${indent}${name}: ${formatValue(entry, depth + 1)},`
  })
  return `{\n${fields.join('\n')}\n${'  '.repeat(depth)}}`
}
