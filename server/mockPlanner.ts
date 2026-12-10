import { campusEventRegistry } from '../src/events'
import {
  TICKS_PER_DAY, type PlannerContext, type PlannerPort, type ScheduleStep, type ValidationIssue,
} from '../src/shared/simContracts'
import { ScheduleCursor } from './validator'

const library = 'indoor_library'
const cafe = 'indoor_flower_cafe'
const field = 'outdoor_sports_field'
const canteen = 'indoor_dining_hall'
const classroom = 'indoor_teaching_building'

const routines = [
  { topic: '建筑速写', book: '园林与建筑', drink: '桂花拿铁', afterLunch: library, afternoon: cafe },
  { topic: '算法练习', book: '计算的故事', drink: '冰美式', afterLunch: library, afternoon: field },
  { topic: '植物标本笔记', book: '校园植物志', drink: '茉莉花茶', afterLunch: cafe, afternoon: library },
  { topic: '街区步行调查', book: '城市意象', drink: '手冲咖啡', afterLunch: field, afternoon: cafe },
  { topic: '现代诗选读', book: '四季诗选', drink: '燕麦拿铁', afterLunch: library, afternoon: cafe },
  { topic: '水质监测作业', book: '湖泊生态', drink: '柠檬冰茶', afterLunch: field, afternoon: library },
]

interface Visit {
  locale: string
  eventId: string
  args?: ScheduleStep['args']
  duration?: number
  note: string
  after: string
}

/** Each window ends at a campus clock time. A late replan skips elapsed windows. */
function visit(cursor: ScheduleCursor, until: number, activity: Visit) {
  const travel = cursor.ctx.topology.slots_10min[cursor.locale]?.[activity.locale]
  if (!Number.isInteger(travel)) return
  const available = until - cursor.tick - travel
  const timing = campusEventRegistry.get(activity.eventId)!.timing
  const args = { ...activity.args }
  if (timing.kind === 'bounded') {
    if (available < timing.minSlots) return
    args.slots = Math.min(available, timing.maxSlots, activity.duration ?? timing.maxSlots)
  } else if (timing.kind !== 'fixed' || available < timing.slots) {
    return
  }
  if (cursor.moveTo(activity.locale) && cursor.append(activity.eventId, args, activity.note, until)) {
    cursor.fillUntil(until, activity.after)
  }
}

function timetable(ctx: PlannerContext): ScheduleStep[] {
  const cursor = new ScheduleCursor(ctx)
  cursor.resumeTrip()
  if (ctx.requestedDestination && ctx.topology.locales.some(place => place.id === ctx.requestedDestination)) {
    if (cursor.moveTo(ctx.requestedDestination)) {
      cursor.append('idle', { slots: 1, reason: '先在这里看看。' }, '临时停留')
    }
  }

  const index = routines.findIndex((_, i) => ctx.student.dorm === 'home_' + String(i + 1).padStart(2, '0'))
  const ordinal = Math.max(0, index)
  const routine = routines[ordinal]
  const offset = ordinal % 2
  const wake = 42 + ordinal % 3
  const home = ctx.student.dorm
  const atHome = (until: number, eventId: string, note: string) => visit(cursor, until, {
    locale: home, eventId, note, args: eventId === 'idle' ? { reason: note } : {}, after: note,
  })
  const meal = (until: number, note: string, food: string) => visit(cursor, until, {
    locale: canteen, eventId: 'eat_at_canteen', args: { meal_note: food }, note, after: '吃好啦，收拾一下餐盘。',
  })
  const activity = (until: number, locale: string, note: string) => {
    if (locale === library) {
      const args = (ctx.day + ordinal) % 2 ? { topic: routine.topic } : { book_title: routine.book }
      visit(cursor, until, { locale, eventId: 'study_in_library', args, note, after: '把刚刚读到的要点记下来。' })
    } else if (locale === cafe) {
      visit(cursor, until, { locale, eventId: 'drink_at_cafe', args: { drink: routine.drink },
        duration: 2 + ordinal % 3, note, after: '看看窗边的花，顺手整理一下笔记。' })
    } else {
      visit(cursor, until, { locale, eventId: 'jog_at_sports_field', duration: 3 + ordinal % 3,
        note, after: '跑完了，在场边拉伸、喝口水。' })
    }
  }

  atHome(wake, 'sleep_in_dorm', '夜间休息')
  atHome(wake + 2, 'idle', '起床洗漱，带好今天要用的书。')
  meal(52 + offset, '早餐', ordinal % 2 ? '青菜汤面' : '豆浆和包子')
  visit(cursor, 62, { locale: classroom, eventId: 'attend_class', note: '上午课程', after: '整理课堂笔记。' })
  activity(70, library, '课后自习')
  meal(77 + offset, '午餐', ordinal % 2 ? '番茄鸡蛋盖饭' : '菌菇米线')
  activity(88 + offset, routine.afterLunch, '午后安排')
  activity(99 + offset, routine.afternoon, '下午活动')
  const remaining = [library, field, cafe].find(place => place !== routine.afterLunch && place !== routine.afternoon)!
  activity(106 + offset, remaining, '晚饭前的自由时间')
  meal(113 + offset, '晚餐', ordinal % 2 ? '时蔬炒饭' : '小馄饨')
  activity(127 + offset, ordinal % 2 ? cafe : library, ordinal % 2 ? '晚间放松' : '晚自习')
  atHome(133 + offset, 'idle', '洗漱、整理书包，准备休息。')
  atHome(TICKS_PER_DAY, 'sleep_in_dorm', '回寝就寝')
  cursor.fillUntil(TICKS_PER_DAY)
  return cursor.steps
}

interface MockPlannerOptions {
  /** For tests only. Infinity exercises the barrier's deterministic repair. */
  invalidAttempts?: number
  onAttempt?: (ctx: PlannerContext, previousErrors?: ValidationIssue[]) => void
}

export class MockPlanner implements PlannerPort {
  private readonly attempts = new WeakMap<PlannerContext, number>()

  constructor(private readonly options: MockPlannerOptions = {}) {}

  planDay(ctx: PlannerContext, previousErrors?: ValidationIssue[]): ScheduleStep[] {
    return this.propose(ctx, previousErrors)
  }

  replanRemaining(ctx: PlannerContext, previousErrors?: ValidationIssue[]): ScheduleStep[] {
    return this.propose(ctx, previousErrors)
  }

  private propose(ctx: PlannerContext, previousErrors?: ValidationIssue[]): ScheduleStep[] {
    this.options.onAttempt?.(ctx, previousErrors)
    const schedule = timetable(ctx)
    if (this.options.invalidAttempts) {
      const attempt = previousErrors ? (this.attempts.get(ctx) ?? 0) + 1 : 1
      this.attempts.set(ctx, attempt)
      if (attempt <= this.options.invalidAttempts && schedule.length) schedule[0].startTick++
    }
    return schedule
  }
}

/** Deterministic offline decision for one open window. A future commitment always gets its walk. */
export function planFallbackSegment(ctx: PlannerContext, schedule: readonly ScheduleStep[],
    courses: readonly { targetStudentIds: string[]; startTick: number; endTick: number; courseName: string }[] = []): ScheduleStep[] {
  const cursor = new ScheduleCursor(ctx)
  cursor.resumeTrip()
  if (ctx.requestedDestination) cursor.moveTo(ctx.requestedDestination)
  const anchor = schedule.find(step => step.startTick >= ctx.currTick)
  // A late resumed trip can leave only one bedtime slot. Plan the rest of that night
  // in the same segment so validation sees the actual return journey and midnight.
  if (cursor.steps.length && (anchor || cursor.tick < 135)) return cursor.steps
  if (anchor) {
    cursor.moveTo(anchor.locale)
    cursor.fillUntil(Math.min(anchor.startTick, cursor.tick + 9), '提前到附近，顺便整理一下笔记。')
    const appointmentId = anchor.args.appointment_id ?? anchor.approachForAppointmentId
    if (typeof appointmentId === 'string') {
      for (const step of cursor.steps) step.approachForAppointmentId = appointmentId
    }
    return cursor.steps
  }

  if (cursor.tick >= 135) {
    cursor.moveTo(ctx.student.dorm)
    if (cursor.tick === TICKS_PER_DAY - 1 && cursor.locale === ctx.student.dorm) {
      cursor.steps.push({ startTick: cursor.tick, endTick: TICKS_PER_DAY, slots: 1,
        locale: cursor.locale, eventId: 'sleep_in_dorm', args: { slots: 1 }, note: '睡到明早' })
    } else cursor.fillUntil(TICKS_PER_DAY)
    return cursor.steps
  }
  const end = Math.min(ctx.currTick + 12, 135)
  const upcoming = courses.find(course => course.targetStudentIds.includes(ctx.student.id) &&
    course.endTick - Math.max(course.startTick, cursor.tick + ctx.topology.slots_10min[cursor.locale][classroom]) >= 2 &&
    course.startTick < end)
  const meal = [[42, 54], [66, 81], [102, 117]].find(([start, stop]) => ctx.currTick >= start && ctx.currTick < stop &&
    !schedule.some(s => s.eventId === 'eat_at_canteen' && s.startTick >= start && s.startTick < stop))
  if (meal && (!upcoming || ctx.currTick + ctx.topology.slots_10min[cursor.locale][canteen] + 2 +
      ctx.topology.slots_10min[canteen][classroom] <= upcoming.startTick)) {
    cursor.moveTo(canteen)
    cursor.append('eat_at_canteen', {}, '去窗口看看今天吃什么')
  } else if (upcoming) {
    cursor.moveTo(classroom)
    cursor.fillUntil(upcoming.startTick, '提前翻翻讲义。')
    cursor.append('attend_class', { slots: Math.min(6, upcoming.endTick - cursor.tick) }, upcoming.courseName)
  } else {
    const places = [library, cafe, field, 'outdoor_plaza_01']
    const index = Number(ctx.student.id.slice(-2)) + Math.floor(ctx.currTick / 10) + ctx.day
    const place = places[index % places.length]
    const activity = place === library ? 'study_in_library' : place === cafe ? 'drink_at_cafe' :
      place === field ? 'jog_at_sports_field' : 'read_bulletin_board'
    visit(cursor, end, { locale: place, eventId: activity, duration: 4, note: '课余安排', after: '收拾一下，想想接下来去哪。' })
  }
  if (!cursor.steps.length) cursor.fillUntil(end)
  return cursor.steps
}
