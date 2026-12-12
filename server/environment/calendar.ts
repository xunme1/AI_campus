import type { ActivityWindow, CampusActivity } from '../../src/shared/activities'
import { weekday } from '../../src/shared/activities'
import type { CampusWeather } from '../../src/shared/protocol'
import type { BulletinPost } from '../worldState'

export const field = 'outdoor_sports_field'
export const cafe = 'indoor_flower_cafe'
export const library = 'indoor_library'
export const plaza = 'outdoor_plaza_01'
export const classroom = 'indoor_teaching_building'
export const venues: Record<string, string> = { [field]: '操场', [cafe]: '花房咖啡厅', [library]: '图书馆', [plaza]: '中心广场' }
// Six students in this world. A short run can really sell out.
export const dailyStock = 3
const monday = (day: number) => day - (day - 1) % 7

/** Never passed to a model. Monday is day 1. Every week has distinct instances. */
export function calendar(day: number) {
  const start = monday(day)
  return [
    { id: 'show-' + start, kind: 'exhibition', locale: library, title: '光影里的校园摄影展',
      day: start + 1, untilDay: start + 4, startTick: 54, endTick: 120, release: start, publishTick: 84 },
    { id: 'cup-' + start, kind: 'drink', locale: cafe, title: '桂花生椰拿铁',
      day: start + 2, untilDay: start + 6, startTick: 84, endTick: 108, release: start + 2, publishTick: 60 },
    { id: 'stage-' + start, kind: 'concert', locale: field, title: '周末草坪歌会',
      day: start + 5, untilDay: start + 5, startTick: 114, endTick: 126, release: start + 3, publishTick: 48 },
  ] as const
}

export interface EnvironmentState {
  day: number
  sold: number
  cancelled: boolean
  /** One admission for a given person and event per day. */
  visited: string[]
  /** Record an attention check even if the person did not notice the cue. */
  checks: string[]
  reconsidered: Record<string, number>
}

export function freshEnvironment(day: number): EnvironmentState {
  return { day, sold: 0, cancelled: false, visited: [], checks: [], reconsidered: {} }
}

/** Weather is evaluated from sound check onwards. Once cancelled, the same
 * performance cannot restart just because the player changes the weather. */
export function advanceEnvironment(state: EnvironmentState, day: number, tick: number, weather: CampusWeather) {
  if (state.day !== day) Object.assign(state, freshEnvironment(day))
  if (day % 7 === 6 && tick >= 111 && tick < 126 && (weather === 'rain' || weather === 'snow')) state.cancelled = true
}

export function activitiesAt(state: EnvironmentState, day: number, tick: number): CampusActivity[] {
  const result: CampusActivity[] = []
  for (const { release, publishTick, ...a } of calendar(day)) {
    if (day < release || day === release && tick < publishTick || day > a.untilDay) continue
    const onDay = day >= a.day
    const stage = a.kind === 'concert'
    const phase = stage && onDay && state.cancelled ? 'cancelled' :
      onDay && tick >= a.endTick ? 'closed' :
      onDay && tick >= a.startTick ? 'live' :
      stage && (onDay || day === a.day - 1 && tick >= 84) ? 'setup' : 'announced'
    result.push({ ...a, phase, ...(a.kind === 'drink' ? { remaining: Math.max(0, dailyStock - state.sold) } : {}) })
  }
  return result
}

export function windowOf(a: ActivityWindow): ActivityWindow {
  const { day, untilDay, startTick, endTick } = a
  return { day, untilDay, startTick, endTick }
}

export function expired(window: ActivityWindow, day: number, tick: number) {
  return day > window.untilDay || day === window.untilDay && tick >= window.endTick
}

export function currentActivity(id: string, day: number, tick: number) {
  return calendar(day).some(a => a.id === id && (a.release < day || a.release === day && tick >= a.publishTick)
    && !expired(a, day, tick))
}

export function description(a: CampusActivity) {
  const clock = (tick: number) => Math.floor(tick / 6) + ':' + String(tick % 6 * 10).padStart(2, '0')
  const dates = weekday(a.day) + (a.day === a.untilDay ? '' : '至' + weekday(a.untilDay) + '每天')
  const when = dates + ' ' + clock(a.startTick) + '–' + clock(a.endTick)
  if (a.phase === 'cancelled') return '今天的操场歌会因天气取消。'
  const detail = { concert: '可在草坪自由听歌', drink: '限时供应，每日限量', exhibition: '在大厅展出，可自由参观' }[a.kind]
  return when + '，' + venues[a.locale] + '，' + detail + '。'
}

export function posters(activities: readonly CampusActivity[], locale: string): BulletinPost[] {
  return activities.flatMap(a => {
    if (a.kind === 'drink' || locale !== plaza && !(locale === classroom && a.kind === 'exhibition')) return []
    return [{ id: 'notice-' + a.id, boardId: locale === plaza ? 'plaza_bulletin_board' : 'lecture_bulletin',
      title: a.title, content: description(a), authorName: '校园活动中心',
      day: a.day - (a.kind === 'concert' ? 2 : 1), tick: a.kind === 'concert' ? 48 : 84 }]
  })
}
