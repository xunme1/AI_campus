import { hobbyAvailable, hobbyByDorm, hobbyNames, type HobbyId } from '../../shared/hobbies'
import type { EventCheckContext, EventRuntimeContext, ValidationResult } from '../types'

export const hobbyParameter = {
  type: 'string', required: true, enum: Object.keys(hobbyNames),
  description: '使用寝室现有的设备，绘画 drawing、钢琴 piano、游戏 gaming 或运动 sport。',
} as const

export const hobbyActivity = {
  timing: { kind: 'bounded', minSlots: 2, maxSlots: 4 },
  effects: { hungerDeltaPerSlot: 1, energyDeltaPerSlot: 1 },
  validateArgs(ctx: EventCheckContext, args: Record<string, unknown>): ValidationResult {
    const hobby = args.hobby as HobbyId
    if (hobbyByDorm[ctx.locale] !== hobby) return { ok: false, reason: '这间寝室没有对应的设备。' }
    return hobbyAvailable(hobby, ctx.tick, Number(args.slots)) ? { ok: true }
      : { ok: false, reason: '请避开寝室安静时间。钢琴和运动限 08:00–21:00，绘画和游戏限 07:00–22:00。' }
  },
  handlers: {
    onTick(ctx: EventRuntimeContext, args: Record<string, unknown>) {
      if (args.hobby === 'sport') ctx.applyNeeds({ energy: -4, hunger: 1 })
    },
  },
  status: 'ready',
} as const
