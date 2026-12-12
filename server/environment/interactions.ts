import type { CampusActivity } from '../../src/shared/activities'
import type { ScheduleStep, StudentKernelSnapshot as Student } from '../../src/shared/simContracts'
import type { MemoryStore } from '../memoryStore'
import { activitiesAt, calendar, description, expired, library, type EnvironmentState } from './calendar'
import { inspectable, readActivity, recordVisit } from './perception'

/** Actual stock and weather are checked at execution, never queried by dry-run
 * planning. Completion, not submitting a tool call, consumes a serving. */
export function interact(state: EnvironmentState, s: Student, step: ScheduleStep, day: number, tick: number, memory: MemoryStore) {
  const { locale, eventId, args } = step
  if (s.locale !== locale || tick !== step.endTick) return
  const record = (summary: string, details: Record<string, unknown>) =>
    memory.recordEnvironment(s.id, { day, tick, locale, eventId, summary, details },
      [memory.dayId(s.id, day), s.id, eventId, tick].join('/'))
  if (eventId === 'join_activity') {
    const a = activitiesAt(state, day, tick - 1).find(item => item.id === args.activity_id && item.locale === locale)
    const option = s.activityOptions?.find(o => o.action === 'join_activity' && o.id === a?.id)
    if (a?.phase === 'cancelled') {
      readActivity(s, a, day, tick)
      const text = description(a)
      recordVisit(s, a, day, tick, text, false)
      return record(text, { activityId: a.id, attended: false })
    }
    if (!a || !option || !s.knownFacts?.some(f => f.id === a.id && f.activity && f.status !== 'heard')) {
      return record('到了现场，没有找到能参加的活动。', { attended: false })
    }
    const visit = s.id + '/' + a.id
    const failed = state.visited.includes(visit) ? '今天已经参加过了。' :
      a.phase !== 'live' || step.startTick < a.startTick || tick > a.endTick ? '到的时候不在开放时间。' :
      a.remaining === 0 ? '店员说今天的限定饮品已经卖完了。' : undefined
    if (!failed) {
      state.visited.push(visit)
      if (a.kind === 'drink') state.sold++
    }
    const text = failed ?? experience(a, step.slots)
    recordVisit(s, a, day, tick, text, !failed)
    return record(text, { activityId: a.id, attended: !failed, ...(a.kind === 'drink' && !failed && { drink: a.title }) })
  }
  if (eventId === 'inspect_activity') {
    const found = activitiesAt(state, day, tick).filter(a => inspectable(a, locale) && !expired(a, day, tick))
    s.activityOptions = s.activityOptions?.filter(o => o.action !== 'inspect_activity' || o.locale !== locale)
    for (const a of found) readActivity(s, a, day, tick, locale)
    return record(found.map(a => a.title + ' · ' + description(a)).join(' ') || '仔细看了一圈，没发现新的活动告示。',
      { notices: found.map(a => a.id) })
  }
}

function experience(a: CampusActivity, slots: number) {
  if (a.kind === 'drink') return '尝了' + a.title + '，闻得到桂花香，入口有椰奶的甜味。'
  if (a.locale === library) return '逛了《' + a.title + '》，在一张镜湖倒影的照片前停了下来。'
  return '在操场听了' + slots * 10 + '分钟的歌，草坪上有人跟着打拍子。'
}

export function discoverAtFinish(state: EnvironmentState, s: Student, step: ScheduleStep, day: number, tick: number) {
  const board = step.eventId === 'read_bulletin_board'
  const menu = step.eventId === 'drink_at_cafe'
  if (!board && !menu) return
  for (const a of activitiesAt(state, day, tick)) {
    if (inspectable(a, step.locale) && !expired(a, day, tick)) readActivity(s, a, day, tick, step.locale)
  }
}

/** The ordinary cafe event allows free text. It must not bypass limited stock. */
export function isSpecialOrder(step: Pick<ScheduleStep, 'eventId' | 'args'>, day: number) {
  if (step.eventId !== 'drink_at_cafe' || typeof step.args.drink !== 'string') return false
  const request = step.args.drink.replace(/[\s·、，]/gu, '')
  return calendar(day).some(a => a.kind === 'drink' && request.includes(a.title))
}
