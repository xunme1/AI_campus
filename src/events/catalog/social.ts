import { defineEvent } from '../registry'
import { TICKS_PER_DAY } from '../../shared/simContracts'

/** 双人偶遇与多人邀约/派对事件模板 */
export const socialEvents = [
  defineEvent<{ slots: number; target_id: string; opening_line: string; max_slots: number }>({
    id: 'initiate_chat',
    name: '向在场同学搭话',
    category: 'social',
    description: '偶遇或同处一室时，主动向对方开口寒暄或聊天，对话将在合法时间片上限内完成。',
    scope: {
      kind: 'locales',
      locales: [
        'outdoor_*',
        'indoor_library',
        'indoor_dining_hall',
        'indoor_flower_cafe',
        'indoor_teaching_building',
        'home_*',
      ],
      requireOtherAgent: true,
      minParticipants: 2,
      maxParticipants: 2,
    },
    timing: { kind: 'bounded', minSlots: 1, maxSlots: 3 },
    interruptible: true,
    parameters: {
      target_id: { type: 'string', required: true, description: '要搭话的对象 ID' },
      opening_line: { type: 'string', required: true, description: '第一句开场白' },
      max_slots: { type: 'integer', required: true, minimum: 1, maximum: 3, description: '本次聊天最多占用几帧' },
    },
    effects: {
      relationDeltaRange: [-5, 8],
    },
    visual: {
      verb: '交谈',
      poseHint: 'stand',
      bubbleTemplate: (_ctx, args) => String(args.opening_line),
      visualNotes: '双方小人走到相距约 1.5 米处彼此面朝对方站立，轮流张嘴说话并交替弹出对话气泡，听话的一方偶尔点头。',
    },
    validateArgs: (ctx, args) => {
      if (args.slots > args.max_slots) {
        return { ok: false, reason: '聊天帧数 slots 不能超过约定的 max_slots' }
      }
      if (!ctx.nearbyAgentIds.includes(args.target_id)) {
        return { ok: false, reason: `目标 ${args.target_id} 不在当前地点，无法当面搭话` }
      }
      return { ok: true }
    },
    status: 'draft',
  }),

  defineEvent<{
    title: string
    locale: string
    start_tick: number
    duration_slots: number
    invite_ids: string[]
    event_type: 'appointment' | 'group_activity' | 'party'
  }>({
    id: 'propose_social_event',
    name: '发起双人邀约或校园派对',
    category: 'group',
    description: '创建一个未来的双人约会、小组活动或多人校园派对，向指定对象发出邀请并写入后续日程承诺。',
    scope: { kind: 'global' },
    timing: { kind: 'fixed', slots: 1 },
    interruptible: true,
    parameters: {
      event_type: {
        type: 'string',
        required: true,
        enum: ['appointment', 'group_activity', 'party'],
        description: '活动类型：appointment(双人邀约) / group_activity(小组自习或运动) / party(多人校园派对)',
      },
      title: { type: 'string', required: true, description: '活动主题（如：咖啡厅秋日读书派对）' },
      locale: { type: 'string', required: true, description: '约定举办地点 ID' },
      start_tick: { type: 'integer', required: true, minimum: 0, maximum: TICKS_PER_DAY - 1, description: '当天开始时间帧索引' },
      duration_slots: { type: 'integer', required: true, minimum: 2, maximum: 24, description: '活动持续帧数' },
      invite_ids: {
        type: 'array',
        itemsType: 'string',
        required: true,
        description: '首批邀请的同学 ID 列表',
      },
    },
    effects: {
      relationDeltaRange: [3, 12],
    },
    visual: {
      verb: '筹划活动',
      poseHint: 'write',
      bubbleTemplate: (_ctx, args) => `想约大家一起「${String(args.title)}」！`,
      visualNotes:
        '发起阶段：小人头顶弹出邀约气泡；派对正式开始时：所有到场参与者围聚在目标场地的座位/广场中央形成聚会圈，按回合轮流弹出欢快对话气泡与音符/欢呼小特效。',
    },
    validateArgs: (ctx, args) => {
      if (args.start_tick <= ctx.tick) {
        return { ok: false, reason: '活动开始时间必须晚于当前时间帧' }
      }
      if (!Array.isArray(args.invite_ids) || args.invite_ids.length === 0) {
        return { ok: false, reason: '至少需要邀请一位同学' }
      }
      return { ok: true }
    },
    status: 'draft',
  }),
] as const
