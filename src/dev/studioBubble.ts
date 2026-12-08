import type { EventDefinition, EventRuntimeContext } from '../events/types'

/** Evaluate a presentation template without executing the event's simulation hooks. */
export function previewBubble(
  event: EventDefinition<any>, context: Partial<EventRuntimeContext> = {}, templateMode = false,
): string {
  const template = event.visual.bubbleTemplate
  if (!template) return ''
  const runtime: EventRuntimeContext = {
    agentId: 'student_01', agentName: '林知遥', locale: 'outdoor_plaza_01', tick: 0,
    weather: 'clear', hunger: 30, energy: 80, nearbyAgentIds: [], availablePropIds: [],
    emitBubble() {}, recordMemory() {}, applyNeeds() {}, ...context,
  }
  const examples: Record<string, unknown> = {
    book_title: '湖畔手记', topic: '校园植物', title: '湖畔读书会', drink: '拿铁', meal_note: '热面',
    opening_line: '嗨，一起走走吗？', target_locale: runtime.locale, locale: runtime.locale,
    target_id: runtime.nearbyAgentIds[0], invite_ids: runtime.nearbyAgentIds,
  }
  const args: Record<string, unknown> = Object.create(null)
  for (const [key, spec] of Object.entries(event.parameters ?? {})) {
    if (templateMode) args[key] = spec.type === 'array' ? ['{' + key + '}'] : '{' + key + '}'
    else if (Object.hasOwn(examples, key)) args[key] = examples[key]
    else if (spec.enum?.length) args[key] = spec.enum[0]
    else if (spec.type === 'boolean') args[key] = true
    else if (spec.type === 'array') args[key] = []
    else if (spec.type !== 'string') args[key] = spec.minimum ?? 1
    else if (spec.required) args[key] = '示例' + key
  }
  if (event.timing.kind === 'bounded') args.slots = templateMode ? '{slots}' : event.timing.minSlots
  if (typeof template === 'function') {
    try {
      return String(template(runtime, args) ?? '')
    } catch {
      // A code-authored callback can depend on data that is available only during the real event.
      return event.name || event.visual.verb
    }
  }
  if (templateMode) return template
  return template.replace(/\{([a-zA-Z_][\w]*)\}/g, (token, key) => String(args[key] ?? token))
}
