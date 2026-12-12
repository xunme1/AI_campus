import { campusEventRegistry, matchesLocale } from '../src/events'
import {
  TICKS_PER_DAY, type PlannerContext, type PlannerPort, type ScheduleStep, type ValidationIssue,
} from '../src/shared/simContracts'
import type { EnvironmentMemory } from './memoryStore'
import { isCurrentDish, mealAt } from './worldState'
import { completedMeal, mealEvent, mealGap, repeatsMeal, sameSitting, urgentMeal } from './meals'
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

/** Work from the student's own leads. Inspecting a notice ends the segment so
 * the next decision can use what they actually read, including a closed venue. */
function activityWindows(ctx: PlannerContext, freeUntil: (locale: string) => number) {
  if (!ctx.activityOptions?.length || ctx.requestedDestination || ctx.student.energy <= 20 ||
      ctx.student.hunger >= 75 || ctx.currTick < 42) return []
  return ctx.activityOptions.flatMap(option => {
    if (ctx.day < option.day || ctx.day > option.untilDay) return []
    const event = campusEventRegistry.get(option.action)
    if (!event || !matchesLocale(event.scope, option.locale) || (option.action === 'join_activity' && !option.id)) return []
    const travel = ctx.topology.slots_10min[ctx.currLocale]?.[option.locale]
    if (!Number.isInteger(travel) || travel < 0) return []
    // Seeing a poster doesn't mean everyone will cross campus to attend.
    if (option.action === 'join_activity' && option.interest < (travel ? 64 : 59)) return []
    const arrival = ctx.currTick + travel
    const start = Math.max(arrival, option.startTick)
    const until = Math.min(option.endTick, freeUntil(option.locale))
    if (start >= until) return []
    return [{ option, start, until, wait: start - arrival }]
  }).sort((a, b) => b.option.interest - a.option.interest || a.until - b.until)
}

function attend(cursor: ScheduleCursor, window: ReturnType<typeof activityWindows>[number]) {
  const { option, start, until } = window
  cursor.moveTo(option.locale)
  cursor.fillUntil(start, '稍等一会儿就开始了。')
  if (option.action === 'inspect_activity') {
    cursor.append(option.action, {}, '去现场看看具体写了什么。')
  } else {
    const duration = option.locale === cafe ? 2 : option.interest >= 80 ? 4 : 3
    const slots = Math.min(duration, until - start)
    cursor.append(option.action, { activity_id: option.id, slots }, option.title)
  }
}

type Courses = readonly { targetStudentIds: string[]; startTick: number; endTick: number; courseName: string }[]
const meals = [[42, 54], [66, 81], [102, 117]]

function reachableCourse(ctx: PlannerContext, courses: Courses, leaveBy = TICKS_PER_DAY) {
  const arrival = ctx.currTick + ctx.topology.slots_10min[ctx.currLocale][classroom]
  return courses.find(course => course.startTick < 135 && course.targetStudentIds.includes(ctx.student.id) &&
    Math.min(course.endTick, leaveBy) - Math.max(course.startTick, arrival) >= 2)
}

/** A gap may precede a promise. Leave enough time for both walks, and never
 * treat a reservation as a meal that the student has already eaten. */
export function planMealSegment(ctx: PlannerContext, schedule: readonly ScheduleStep[], courses: Courses = [],
    experiences?: readonly EnvironmentMemory[]): ScheduleStep[] {
  const { currTick: now, day, topology: { slots_10min: travel } } = ctx
  if (now < 42 || now >= 135 || ctx.requestedDestination || ctx.interruptedTrip) return []
  const urgent = urgentMeal(ctx.student.hunger, now)
  if (!urgent && !meals.some(([start, stop]) => start <= now && now < stop)) return []
  const arrival = now + travel[ctx.currLocale][canteen]
  const period = mealAt(arrival)
  const ateRecently = (end: number, meal: unknown) => end <= now &&
    (arrival - end < mealGap || (!urgent && meal === period))
  // Action results survive replanning, manual reflection and restart. Callers
  // without a memory store can still use the executed prefix of the schedule.
  const eaten = experiences
    ? repeatsMeal(arrival, ctx.student.hunger, experiences.filter(e => completedMeal(e, day, now)))
    : schedule.some(s => mealEvent(s.eventId) && (!('status' in s) || s.status === 'completed') &&
      s.endTick - s.startTick >= 2 && ateRecently(s.endTick, mealAt(s.startTick)))
  if (eaten) return []
  const future = schedule.filter(s => s.startTick >= now && !('status' in s && s.status === 'cancelled'))
  if (future.some(s => mealEvent(s.eventId) && sameSitting(s.startTick, arrival, urgent))) return []
  const anchor = future[0]
  const course = reachableCourse(ctx, courses)
  const until = Math.min(135, anchor ? anchor.startTick - travel[canteen][anchor.locale] : 135,
    course ? course.startTick - travel[canteen][classroom] : 135)
  const cursor = new ScheduleCursor(ctx)
  if (!cursor.moveTo(canteen)) return []
  const dish = ctx.goals?.find(g => g.day === day && g.status === 'pending' && g.eventId === 'eat_at_canteen' &&
    isCurrentDish(g.factId, day, cursor.tick))
  if (!cursor.append('eat_at_canteen', { ...dish?.args },
      dish?.title ?? (urgent ? '已经很饿了，先到食堂补餐' : '去窗口看看今天吃什么'), until)) return []
  return cursor.steps
}

/** Deterministic offline decision for one open window. A future commitment always gets its walk. */
export function planFallbackSegment(ctx: PlannerContext, schedule: readonly ScheduleStep[], courses: Courses = [],
    experiences?: readonly EnvironmentMemory[]): ScheduleStep[] {
  const food = planMealSegment(ctx, schedule, courses, experiences)
  if (food.length) return food
  const cursor = new ScheduleCursor(ctx)
  cursor.resumeTrip()
  if (ctx.requestedDestination) cursor.moveTo(ctx.requestedDestination)
  const anchor = schedule.find(step => step.startTick >= ctx.currTick && !('status' in step && step.status === 'cancelled'))
  // A late resumed trip can leave only one bedtime slot. Plan the rest of that night
  // in the same segment so validation sees the actual return journey and midnight.
  if (cursor.steps.length && (anchor || cursor.tick < 135)) return cursor.steps
  const departBy = (locale: string) => anchor
    ? anchor.startTick - ctx.topology.slots_10min[locale][anchor.locale] : TICKS_PER_DAY
  // Don't turn an evening commitment into a morning walk followed by hours
  // of waiting. Only the final walk and short wait belong to the appointment.
  if (anchor && (cursor.tick >= 135 || departBy(cursor.locale) - cursor.tick <= 6)) {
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
  const nextCourse = reachableCourse(ctx, courses, departBy(classroom))
  const upcoming = nextCourse && nextCourse.startTick < end ? nextCourse : undefined
  // Don't pad a free activity with idle time into the next meal, or leave too
  // little time to walk to a class just outside this planning window.
  const nextMeal = meals.find(([start]) => start > ctx.currTick)?.[0] ?? 135
  const freeUntil = (locale: string) => Math.min(nextMeal, departBy(locale),
    nextCourse ? nextCourse.startTick - ctx.topology.slots_10min[locale][classroom] : 135)
  const pending = ctx.goals?.filter(g => g.day === ctx.day && g.status === 'pending') ?? []
  const windows = activityWindows(ctx, freeUntil)
  const ready = windows.find(w => w.wait <= 2)
  // Shorten optional plans before an upcoming start instead of waiting at the venue for hours.
  const later = windows.find(w => w.wait > 2 && w.option.interest >= 70)
  const leaveBy = (locale: string) => Math.min(end, freeUntil(locale),
    later ? later.start - ctx.topology.slots_10min[locale][later.option.locale] : end)
  if (ready && (upcoming || ready.option.endTick <= end || !pending.length)) {
    attend(cursor, ready)
  } else if (upcoming) {
    cursor.moveTo(classroom)
    cursor.fillUntil(upcoming.startTick, '提前翻翻讲义。')
    const available = Math.min(upcoming.endTick, departBy(classroom)) - cursor.tick
    cursor.append('attend_class', { slots: Math.min(6, available) }, upcoming.courseName)
  } else if (ctx.student.energy <= 20) {
    visit(cursor, leaveBy(ctx.student.dorm), { locale: ctx.student.dorm, eventId: 'sleep_in_dorm', duration: 4,
      note: '有点累，先补个觉。', after: '慢慢醒醒神。' })
  } else {
    // A new interest waits for a real free window. Don't displace a walk, meal,
    // class, sleep or reserved appointment, or assume the goal is already done.
    for (const goal of pending) {
      if (goal.eventId === 'eat_at_canteen') continue
      visit(cursor, leaveBy(goal.locale), { locale: goal.locale, eventId: goal.eventId, args: goal.args,
        duration: 4, note: goal.title, after: '歇一会儿，想想接下来的安排。' })
      if (cursor.steps.length) return cursor.steps
    }
    if (ready) {
      attend(cursor, ready)
      return cursor.steps
    }
    const places = [library, cafe, field, 'outdoor_plaza_01']
    const index = Number(ctx.student.id.slice(-2)) + Math.floor(ctx.currTick / 10) + ctx.day
    const place = places[index % places.length]
    const activity = place === library ? 'study_in_library' : place === cafe ? 'drink_at_cafe' :
      place === field ? 'jog_at_sports_field' : 'read_bulletin_board'
    visit(cursor, leaveBy(place), { locale: place, eventId: activity, duration: 4,
      note: '课余安排', after: '收拾一下，想想接下来去哪。' })
  }
  if (!cursor.steps.length) cursor.fillUntil(leaveBy(cursor.locale))
  return cursor.steps
}
