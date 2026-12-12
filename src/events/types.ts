import type { PoseKind } from '../renderer/hd2d/villagerPose'
import type { CampusWeather } from '../shared/protocol'

/** 事件大类 */
export type EventCategory = 'basic' | 'solo' | 'social' | 'group' | 'world'

/**
 * 耗时契约（严格对齐离散最小时间片 Δt，1 帧 = 10 分钟）
 * - fixed: 固定占用 slots 帧（如室内换物体 1 帧、食堂吃饭 2 帧）
 * - bounded: 允许智能体在 [minSlots, maxSlots] 区间内自行规划整数帧数
 * - dynamic: 运行时按世界拓扑/参数动态计算固定帧数（如 move_to 查校园距离表）
 */
export type EventTiming =
  | { kind: 'fixed'; slots: number }
  | { kind: 'bounded'; minSlots: number; maxSlots: number }
  | {
      kind: 'dynamic'
      /** 用于生成给 LLM 的耗时说明 */
      description: string
      computeSlots: (ctx: EventCheckContext, args: Record<string, unknown>) => number
    }

/**
 * 环境作用域：决定智能体身处何地时，系统才会把该事件暴露到 Function Calling 列表中
 */
export type EventScope =
  | { kind: 'global'; requireOtherAgent?: boolean }
  | {
      kind: 'locales'
      /** 允许触发的地点 ID 列表（对齐 public/campus_topology.json，支持前缀如 'home_'） */
      locales: readonly string[]
      /** 可选：依赖的道具 ID 或名称关键词 */
      props?: readonly string[]
      /** 是否要求同地点至少有另一名可交互 NPC（用于双人/多人社交事件） */
      requireOtherAgent?: boolean
      /** 最小/最大参与人数（用于双人邀约或多人派对） */
      minParticipants?: number
      maxParticipants?: number
    }

/** Function Calling 参数项定义（自动编译为标准 OpenAI JSON Schema） */
export interface EventParamSpec {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'array'
  description: string
  required?: boolean
  enum?: readonly (string | number)[]
  minimum?: number
  maximum?: number
  itemsType?: 'string' | 'integer' | 'number'
}

/** 声明式数值影响（供默认执行器与日程推演使用） */
export interface EventEffects {
  /** 每帧饥饿度变化（正数变饿，负数吃饱） */
  hungerDeltaPerSlot?: number
  /** 每帧精力变化（正数恢复，负数消耗） */
  energyDeltaPerSlot?: number
  /** 完成后一次性饥饿度变化 */
  hungerDeltaOnFinish?: number
  /** 完成后一次性精力变化 */
  energyDeltaOnFinish?: number
  /** 社交互动默认关系分变化参考范围 */
  relationDeltaRange?: readonly [number, number]
}

/**
 * 画面表现规格：
 * 你只需要填好基础动作词、期望姿势、气泡模板以及自然语言的 visualNotes（画面大概表现效果），
 * 就可以直接把该事件定义交给 AI，由 AI 补齐自定义动画或前端表现代码！
 */
export interface EventVisualSpec {
  /**
   * 传给渲染器 RosterMember.verb 的动作词。
   * 会自动匹配 villagerPose.ts 中内置的 24 种像素姿势（如：睡觉/吃饭/喝咖啡/阅读/写作/张贴/坐下/躺下/眺望/整理）。
   */
  verb: string
  /** 期望触发的内置像素姿势（与 verb 互相提示，方便 AI 对齐渲染层） */
  poseHint?: PoseKind
  /** 可选：希望小人站到哪个道具旁边执行（道具 ID 或关键词） */
  propAnchor?: string
  /** 可选：触发时头顶气泡模板（如 "正在读《{book_title}》..."）或动态函数 */
  bubbleTemplate?: string | ((ctx: EventRuntimeContext, args: Record<string, unknown>) => string)
  /**
   * 给人类和 AI 看的「画面表现需求说明」：
   * 描述小人触发该事件时在 HD-2D 画面上应该长什么样（移动轨迹、朝向、特效、气泡、多人站位等）。
   * 后续让 AI 开发或强化该事件表现时，直接以此字段作为实现规范！
   */
  visualNotes: string
}

/** 校验/筛选阶段上下文 */
export interface EventCheckContext {
  agentId: string
  agentName: string
  locale: string
  tick: number
  weather: CampusWeather
  hunger: number
  energy: number
  /** 同处当前地点的其他 NPC ID 列表 */
  nearbyAgentIds: readonly string[]
  /** 当前地点内可用（未被占用）的道具 ID 列表 */
  availablePropIds: readonly string[]
  /** 气泡和行动历程使用的地点展示名 */
  localeName?: (locale: string) => string
  /** 查询两地之间的固定移动帧数 */
  travelSlots?: (fromLocale: string, toLocale: string) => number | undefined
  /** 当前学生在此地点和时间已知的活动，由日程校验器提供。 */
  canJoinActivity?: (activityId: string, slots: number) => boolean
}

/** 运行时执行钩子上下文（后端模拟引擎调用） */
export interface EventRuntimeContext extends EventCheckContext {
  /** 向前端发出气泡或状态更新 */
  emitBubble: (text: string) => void
  /** 写入一条行动历程记忆 */
  recordMemory: (text: string) => void
  /** 触发数值变更 */
  applyNeeds: (delta: { hunger?: number; energy?: number }) => void
  /** 触发社交关系变更 */
  updateRelation?: (targetId: string, deltaScore: number, impression?: string) => void
}

/** 校验结果 */
export type ValidationResult = { ok: true } | { ok: false; reason: string }

/** 事件生命周期钩子（简单事件可省略，由引擎走通用默认逻辑；复杂事件可自定义覆写） */
export interface EventHandlers<TArgs extends Record<string, unknown> = Record<string, unknown>> {
  onStart?: (ctx: EventRuntimeContext, args: TArgs) => void
  onTick?: (ctx: EventRuntimeContext, args: TArgs, elapsedSlots: number, totalSlots: number) => void
  onFinish?: (ctx: EventRuntimeContext, args: TArgs) => void
  onInterrupt?: (ctx: EventRuntimeContext, args: TArgs, reason: string, elapsedSlots: number) => void
}

/** 统一事件注册接口（唯一开发入口） */
export interface EventDefinition<TArgs extends Record<string, unknown> = Record<string, unknown>> {
  /** 唯一标识，直接用作 LLM Function Calling 的 function.name（建议 snake_case） */
  id: string
  /** 中文展示名 */
  name: string
  category: EventCategory
  /** 给 LLM 看的函数功能说明 */
  description: string
  /** 触发环境作用域（决定何时动态暴露给 LLM） */
  scope: EventScope
  /** 离散时间片耗时规则 */
  timing: EventTiming
  /** 执行期间是否允许被偶遇/通知打断（如睡觉通常为 false） */
  interruptible: boolean
  /** Function Calling 参数表（bounded 类型的 slots 参数可由注册中心自动补全） */
  parameters?: Record<string, EventParamSpec>
  /** 声明式生理/社交数值影响 */
  effects?: EventEffects
  /** 画面表现描述与动画绑定 */
  visual: EventVisualSpec
  /** 开发状态标记：draft=已填注册表待AI补细节，ready=已实现完整逻辑与表现 */
  status?: 'draft' | 'ready'
  /** 可选：动态前置可用性检查（例如道具是否空闲、是否已到晚上、好感度是否足够） */
  isAvailable?: (ctx: EventCheckContext) => ValidationResult
  /** 可选：自定义参数合法性校验 */
  validateArgs?: (ctx: EventCheckContext, args: TArgs) => ValidationResult
  /** 可选：自定义生命周期执行函数 */
  handlers?: EventHandlers<TArgs>
}

/** 标准 OpenAI / 通用 LLM Function Calling 工具格式 */
export interface OpenAIFunctionTool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: {
      type: 'object'
      properties: Record<string, unknown>
      required: string[]
      additionalProperties: false
    }
  }
}
