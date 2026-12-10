import type {
  EventCheckContext,
  EventDefinition,
  EventParamSpec,
  EventScope,
  OpenAIFunctionTool,
  ValidationResult,
} from './types'

/** 语义辅助函数：提供完整 TypeScript 自动补全与类型检查，方便团队成员和 AI 填写新事件 */
export function defineEvent<TArgs extends Record<string, unknown> = Record<string, unknown>>(
  def: EventDefinition<TArgs>
): EventDefinition<TArgs> {
  return def
}

export function matchesLocale(scope: EventScope, locale: string): boolean {
  if (scope.kind === 'global') return true
  return scope.locales.some((rule) =>
    rule.endsWith('*') ? locale.startsWith(rule.slice(0, -1)) : rule === locale
  )
}

function buildTimingHint(def: EventDefinition): string {
  switch (def.timing.kind) {
    case 'fixed':
      return `固定耗时 ${def.timing.slots} 个时间片。`
    case 'bounded':
      return `耗时可在 ${def.timing.minSlots}～${def.timing.maxSlots} 个时间片之间选择。`
    case 'dynamic':
      return `动态耗时：${def.timing.description}。`
  }
}

function paramToJsonSchema(spec: EventParamSpec): Record<string, unknown> {
  const schema: Record<string, unknown> = {
    type: spec.type,
    description: spec.description,
  }
  if (spec.enum) schema.enum = [...spec.enum]
  if (spec.minimum !== undefined) schema.minimum = spec.minimum
  if (spec.maximum !== undefined) schema.maximum = spec.maximum
  if (spec.type === 'array' && spec.itemsType) {
    schema.items = { type: spec.itemsType }
  }
  return schema
}

function matchesType(value: unknown, type: EventParamSpec['type']): boolean {
  switch (type) {
    case 'integer': return Number.isSafeInteger(value)
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'array': return Array.isArray(value)
    default: return typeof value === type
  }
}

/**
 * 镜湖校园统一事件注册中心：
 * 1. 所有事件在此集中登记，启动时校验定义完整性；
 * 2. 根据智能体当前环境动态筛选合法事件并一键导出 LLM Function Calling tools；
 * 3. 直接提供给日程校验器校验单步行动的时间片、地点与参数合法性。
 */
export class EventRegistry {
  private readonly events = new Map<string, EventDefinition<any>>()

  register<TArgs extends Record<string, unknown>>(def: EventDefinition<TArgs>): this {
    if (!/^[a-z][a-z0-9_]*$/.test(def.id)) {
      throw new Error(`事件 id "${def.id}" 必须为小写 snake_case（用于 Function Calling）`)
    }
    if (this.events.has(def.id)) {
      throw new Error(`重复注册事件 id: "${def.id}"`)
    }
    if (def.timing.kind === 'fixed' && (!Number.isInteger(def.timing.slots) || def.timing.slots < 1)) {
      throw new Error(`事件 "${def.id}" 的固定时间片必须为正整数`)
    }
    if (
      def.timing.kind === 'bounded' &&
      (!Number.isInteger(def.timing.minSlots) ||
        !Number.isInteger(def.timing.maxSlots) ||
        def.timing.minSlots < 1 ||
        def.timing.maxSlots < def.timing.minSlots)
    ) {
      throw new Error(`事件 "${def.id}" 的时间片区间 [${def.timing.minSlots}, ${def.timing.maxSlots}] 非法`)
    }
    this.events.set(def.id, def)
    return this
  }

  registerAll(defs: readonly EventDefinition<any>[]): this {
    for (const def of defs) this.register(def)
    return this
  }

  get(id: string): EventDefinition<any> | undefined {
    return this.events.get(id)
  }

  listAll(): EventDefinition<any>[] {
    return [...this.events.values()]
  }

  listPairActivities() {
    return this.listAll().filter(event =>
      event.id !== 'initiate_chat' && event.id !== 'propose_social_event' &&
      event.scope.kind === 'locales' &&
      ((event.scope.minParticipants ?? 1) >= 2 || event.category === 'social' || event.category === 'group'))
  }

  /** 按智能体当前所处环境与状态，筛选出所有「合法且可用」的事件 */
  getAvailableEvents(ctx: EventCheckContext): EventDefinition<any>[] {
    const out: EventDefinition<any>[] = []
    for (const def of this.events.values()) {
      if (this.checkAvailability(def, ctx).ok) {
        out.push(def)
      }
    }
    return out
  }

  /** 校验某事件在当前上下文下是否可用 */
  checkAvailability(def: EventDefinition<any>, ctx: EventCheckContext): ValidationResult {
    if (!matchesLocale(def.scope, ctx.locale)) {
      return { ok: false, reason: `事件「${def.name}」不能在当前地点（${ctx.locale}）触发` }
    }
    if (def.scope.requireOtherAgent && ctx.nearbyAgentIds.length === 0) {
      return { ok: false, reason: `事件「${def.name}」需要当前地点有其他可交互角色` }
    }
    if (def.scope.kind === 'locales') {
      if (def.scope.props && def.scope.props.length > 0 && ctx.availablePropIds.length > 0) {
        const hasProp = def.scope.props.some((required) =>
          ctx.availablePropIds.some((id) => id === required || id.includes(required))
        )
        if (!hasProp) {
          return { ok: false, reason: `当前地点缺少可用道具（需要：${def.scope.props.join(' / ')}）` }
        }
      }
    }
    if (def.isAvailable) {
      return def.isAvailable(ctx)
    }
    return { ok: true }
  }

  /**
   * 校验智能体提交的一次函数调用（同时用于实时执行和每日日程 Dry-Run 校验器）
   * 返回校验结果以及计算出的精确时间片数 slots
   */
  validateCall(
    id: string,
    ctx: EventCheckContext,
    args: Record<string, unknown>
  ): { ok: true; slots: number; event: EventDefinition<any> } | { ok: false; reason: string } {
    const def = this.events.get(id)
    if (!def) {
      return { ok: false, reason: `未知事件函数 "${id}"` }
    }
    const avail = this.checkAvailability(def, ctx)
    if (!avail.ok) return avail

    // 与导出的工具参数类型、枚举和数值区间保持一致。
    for (const [key, spec] of Object.entries(def.parameters ?? {})) {
      const value = args[key]
      if (spec.required && (value === undefined || value === null || value === '')) {
        return { ok: false, reason: `事件「${def.name}」缺少必填参数 ${key}` }
      }
      if (value === undefined) continue
      if (!matchesType(value, spec.type)) {
        return { ok: false, reason: `事件「${def.name}」的参数 ${key} 应为 ${spec.type} 类型` }
      }
      if (spec.itemsType && Array.isArray(value) && value.some(item => !matchesType(item, spec.itemsType!))) {
        return { ok: false, reason: `参数 ${key} 的每一项都应为 ${spec.itemsType} 类型` }
      }
      if (typeof value === 'number' && spec.minimum !== undefined && value < spec.minimum) {
        return { ok: false, reason: `参数 ${key} 必须大于等于 ${spec.minimum}` }
      }
      if (typeof value === 'number' && spec.maximum !== undefined && value > spec.maximum) {
        return { ok: false, reason: `参数 ${key} 必须小于等于 ${spec.maximum}` }
      }
      if (spec.enum && !spec.enum.includes(value as string | number)) {
        return { ok: false, reason: `参数 ${key} 的值 "${String(value)}" 不在允许范围 [${spec.enum.join(', ')}] 内` }
      }
    }

    // 计算并校验离散时间片数
    let slots: number
    if (def.timing.kind === 'fixed') {
      slots = def.timing.slots
    } else if (def.timing.kind === 'bounded') {
      const raw = args.slots
      if (typeof raw !== 'number' || !Number.isInteger(raw)) {
        return { ok: false, reason: `事件「${def.name}」必须提供整数时间片参数 slots` }
      }
      if (raw < def.timing.minSlots || raw > def.timing.maxSlots) {
        return {
          ok: false,
          reason: `事件「${def.name}」的 slots=${raw} 超出合法区间 [${def.timing.minSlots}, ${def.timing.maxSlots}]`,
        }
      }
      slots = raw
    } else {
      slots = def.timing.computeSlots(ctx, args)
      if (!Number.isInteger(slots) || slots < 1) {
        return { ok: false, reason: `事件「${def.name}」无法计算合法的移动/执行时间片（计算结果：${slots}）` }
      }
    }

    if (def.validateArgs) {
      const custom = def.validateArgs(ctx, args)
      if (!custom.ok) return custom
    }

    return { ok: true, slots, event: def }
  }

  /** 将当前环境下所有合法事件一键导出为标准 OpenAI Function Calling tools 数组 */
  toOpenAITools(ctx: EventCheckContext): OpenAIFunctionTool[] {
    return this.getAvailableEvents(ctx).map((def) => this.toOpenAITool(def))
  }

  /** 为单个事件生成相同的函数定义，包含 bounded 的隐式 slots 参数。 */
  toOpenAITool(def: EventDefinition<any>): OpenAIFunctionTool {
    const properties: Record<string, unknown> = {}
    const required: string[] = []

    // bounded 类型自动补齐标准 slots 参数，无需在每个事件里手写重复定义
    if (def.timing.kind === 'bounded') {
      properties.slots = {
        type: 'integer',
        description: `计划占用的时间片数量（范围 ${def.timing.minSlots}～${def.timing.maxSlots} 帧）`,
        minimum: def.timing.minSlots,
        maximum: def.timing.maxSlots,
      }
      required.push('slots')
    }

    for (const [key, spec] of Object.entries(def.parameters ?? {})) {
      properties[key] = paramToJsonSchema(spec)
      if (spec.required && !required.includes(key)) {
        required.push(key)
      }
    }

    return {
      type: 'function',
      function: {
        name: def.id,
        description: `${def.name}：${def.description} ${buildTimingHint(def)}`,
        parameters: {
          type: 'object',
          properties,
          required,
          additionalProperties: false,
        },
      },
    }
  }
}
