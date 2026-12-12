import type { CampusTopology } from '../src/campusRoutes'
import type { StudentFrame } from '../src/shared/protocol'
import type { ScheduleStep } from '../src/shared/simContracts'
import { defaultPersonas } from '../src/shared/students'
import type { MemoryStore } from './memoryStore'
import { DEFAULT_STATE_DIR, readState, writeState } from './stateFiles'

const classroom = 'indoor_teaching_building'
const plazaBoard = 'plaza_bulletin_board'
const lectureBoard = 'lecture_bulletin'
type BoardId = typeof plazaBoard | typeof lectureBoard
export interface CampusCourse {
  id: string
  courseName: string
  topic: string
  instructor: string
  startTick: number
  endTick: number
  locale: typeof classroom
  targetStudentIds: string[]
}
export type CampusTimetable = CampusCourse[]
export interface BulletinPost {
  id: string
  boardId: BoardId
  title: string
  content: string
  authorName: string
  day: number
  tick: number
}

export interface PublicWorldState {
  timetable: CampusTimetable
  bulletinBoards: Record<BoardId, BulletinPost[]>
  dailyMenu: { breakfast: string[]; lunch: string[]; dinner: string[] }
  libraryBooks: string[]
}

const studentIds = defaultPersonas.map(p => p.id)
const majors = [
  ['建筑设计基础', '图书馆窗洞的采光剖面', '方砚'],
  ['数据结构', '用队列找到最短换乘路线', '钟昊'],
  ['植物形态学', '辨认镜湖岸边的单叶与复叶', '罗苇'],
  ['城市调查方法', '广场人流的十分钟抽样', '金珊'],
  ['中国现代文学', '现代诗里的日常口语', '叶嘉'],
  ['环境监测', '校准水样的溶解氧读数', '宋澄'],
]
function schoolDay(): CampusTimetable {
  const shared: CampusCourse = { id: 'campus-fieldwork', courseName: '校园田野笔记', topic: '把观察和推测分开写',
    startTick: 54, endTick: 60, locale: classroom, targetStudentIds: studentIds, instructor: '杜新' }
  return [shared, ...majors.map(([courseName, topic, instructor], i): CampusCourse => ({
    id: 'seminar-' + (i + 1), courseName, topic, instructor, locale: classroom,
    startTick: 78 + i * 4, endTick: 82 + i * 4, targetStudentIds: [studentIds[i]],
  }))]
}

const menuCycle = [
  { breakfast: ['鲜肉包和豆浆', '青菜汤面', '茶叶蛋'], lunch: ['番茄鸡蛋盖饭', '菌菇米线', '椒盐南瓜'], dinner: ['小馄饨', '时蔬炒饭', '冬瓜排骨汤'] },
  { breakfast: ['葱油花卷', '小米粥', '鸡蛋饼'], lunch: ['土豆牛腩饭', '香菇青菜', '酸汤鱼粉'], dinner: ['荠菜水饺', '照烧鸡排饭', '玉米浓汤'] },
]

export function mealAt(tick: number) {
  return tick < 61 ? 'breakfast' : tick < 98 ? 'lunch' : 'dinner'
}

export function isCurrentDish(factId: string | undefined, day: number, tick: number) {
  return factId?.startsWith(`dish:${day}:${mealAt(tick)}:`)
}

// Requests are free text. A phrase like “来一份荠菜水饺” names the actual
// menu item, but a plausible-sounding dish absent from this menu is not evidence.
const requestText = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const compact = (text: string) => text.replace(/[\s《》“”‘’·，、]/gu, '')
function requestedItem(items: string[], request: string) {
  const words = compact(request)
  return items.find(item => words.includes(compact(item)))
}

/** Stable replay reference. The private daily archive key can differ between runs. */
export function activitySource(day: number, studentId: string, eventId: string, tick: number) {
  return [day, studentId, eventId, tick].join('/')
}

function seededBoards(): PublicWorldState['bulletinBoards'] {
  const boards: PublicWorldState['bulletinBoards'] = { [plazaBoard]: [], [lectureBoard]: [] }
  function post(boardId: BoardId, title: string, content: string, authorName: string) {
    const id = [boardId, 'initial', boards[boardId].length].join('/')
    boards[boardId].push({ id, boardId, title, content, authorName, day: 1, tick: 0 })
  }
  post(plazaBoard, '周末读书会招募', '周六下午三点在图书馆窗边碰头，每人带一本最近读过的书。', '镜湖读书社')
  post(plazaBoard, '跑团招新', '周三傍晚六点在操场南门集合，三公里慢跑，新手也欢迎。', '校园跑团')
  post(plazaBoard, '食堂上新', '午餐二号窗口新增椒盐南瓜，小份也可以单点。', '食堂二号窗口')
  post(lectureBoard, '公共讲座：一扇窗的四季', '周四晚七点教学楼一层，方砚老师带大家从窗户看校园建筑，免预约。', '教务办')
  return boards
}

interface Attendance {
  attended: number
  observed: number
  firstTick?: number
  lastTick?: number
}

interface SavedWorld extends PublicWorldState {
  day: number
  attendance?: Record<string, Attendance>
}

export class WorldStateStore {
  private world: PublicWorldState
  private day: number
  private readonly attendance = new Map<string, Attendance>()

  constructor(topology: CampusTopology, private readonly stateDir: string | null = DEFAULT_STATE_DIR) {
    const saved = readState<SavedWorld>(stateDir, 'world.json')
    this.day = saved?.day ?? 1
    for (const [key, value] of Object.entries(saved?.attendance ?? {})) this.attendance.set(key, value)
    const library = topology.locales.find(l => l.id === 'indoor_library')
    this.world = {
      timetable: schoolDay(), libraryBooks: library?.props.filter(p => p.definition.startsWith('core:book-')).map(p => p.name) ?? [],
      bulletinBoards: saved?.bulletinBoards ?? seededBoards(), dailyMenu: menuCycle[(this.day - 1) % menuCycle.length],
    }
    this.persist()
  }

  private persist() { writeState(this.stateDir, 'world.json', { day: this.day, ...this.world, attendance: Object.fromEntries(this.attendance) }) }

  reset() {
    this.day = 1
    this.world.bulletinBoards = seededBoards()
    this.world.dailyMenu = menuCycle[0]
    this.attendance.clear()
    this.persist()
  }

  private setDay(day: number) {
    if (this.day === day) return
    this.day = day
    this.world.dailyMenu = menuCycle[(day - 1) % menuCycle.length]
    this.attendance.clear()
    this.persist()
  }

  snapshot(day = this.day): PublicWorldState {
    this.setDay(day)
    return structuredClone(this.world)
  }

  /** Account for the actual occupied slot, including a class interrupted before onFinish. */
  observeSlot(student: Pick<StudentFrame, 'id' | 'locale'>, step: ScheduleStep, day: number, endTick: number, memory: MemoryStore) {
    this.setDay(day)
    const tick = endTick - 1
    for (const course of this.world.timetable) {
      if (!course.targetStudentIds.includes(student.id) || tick < course.startTick || tick >= course.endTick) continue
      const key = [memory.dayId(student.id, day), student.id, course.id].join('/')
      const presence = this.attendance.get(key) ?? { attended: 0, observed: 0 }
      if (presence.lastTick !== undefined && tick <= presence.lastTick) continue
      presence.lastTick = tick
      presence.observed++
      if (step.eventId === 'attend_class' && step.locale === course.locale) {
        presence.attended++
        presence.firstTick ??= tick
      }
      this.attendance.set(key, presence)
      if (endTick !== course.endTick) {
        this.persist()
        continue
      }
      const status = !presence.attended ? 'skipped' : presence.attended === course.endTick - course.startTick ? 'attended'
        : presence.firstTick! > course.startTick ? 'late' : 'partial'
      const label = { skipped: '未出席', attended: '全程出席', late: '晚到', partial: '部分出席' }[status]
      const actual = !presence.attended ? step.note ?? step.args.reason : undefined
      memory.recordEnvironment(student.id, { day, tick: endTick, locale: student.locale, eventId: 'class_attendance',
        summary: `${course.courseName}${presence.attended ? '（' + course.topic + '）' : ''}：${label}${actual ? '，当时在' + actual : ''}。`,
        details: { courseId: course.id, courseName: course.courseName, ...(presence.attended && { topic: course.topic }), status, ...presence,
          actualEventId: step.eventId, ...(actual ? { actualActivity: actual } : {}) } }, key + '/attendance')
      this.attendance.delete(key)
      this.persist()
    }
  }

  finishStep(student: Pick<StudentFrame, 'id' | 'name'>, step: ScheduleStep, day: number, memory: MemoryStore,
      notices: BulletinPost[] = []) {
    if ('status' in step && step.status !== 'completed') return
    this.setDay(day)
    const { args, locale, endTick: tick, eventId } = step
    const boardId = locale === classroom ? lectureBoard : plazaBoard
    const eventKey = [memory.dayId(student.id, day), student.id, eventId, tick].join('/')
    const record = (summary: string, details: Record<string, unknown>) =>
      memory.recordEnvironment(student.id, { day, tick, locale, eventId, summary, details }, eventKey)
    switch (eventId) {
      case 'post_campus_bulletin': {
        const posts = this.world.bulletinBoards[boardId]
        const id = activitySource(day, student.id, eventId, tick)
        let post = posts.find(p => p.id === id || p.id === eventKey)
        if (!post) {
          post = { id, day, tick, boardId, title: String(args.title),
            content: String(args.content), authorName: student.name }
          posts.push(post)
          this.persist()
        }
        return record(`贴了《${post.title}》：${post.content}`, { post })
      }
      case 'read_bulletin_board': {
        const posts = [...this.world.bulletinBoards[boardId], ...notices]
        return record(posts.map(p => `《${p.title}》：${p.content}`).join('\n') || '公告栏现在是空的。', { boardId, posts })
      }
      case 'attend_class': {
        const courses = this.world.timetable.filter(c => c.locale === locale &&
          c.startTick < tick && c.endTick > step.startTick)
        return courses.length
          ? record(courses.map(c => `听${c.instructor}老师讲《${c.courseName}》，记下了“${c.topic}”。`).join(''), { courses })
          : record('到了教学楼，课表上这个时段没有课，在课桌旁整理了笔记。', { courses: [] })
      }
      case 'dine_together':
      case 'eat_at_canteen': {
        if (step.endTick - step.startTick < 2) return
        const meal = mealAt(step.startTick)
        const menu = this.world.dailyMenu[meal]
        const request = requestText(args.meal_note)
        const words = request || requestText(step.note)
        const choice = requestedItem(menu, words) ??
          menu.find(item => item === '鲜肉包和豆浆' && /豆浆.*包|包.*豆浆/.test(words))
        const dish = choice ?? menu[(studentIds.indexOf(student.id) + day) % menu.length]
        const substituted = !!request && !choice
        const details = { meal, dish, ...(substituted && { substituted }) }
        const served = substituted ? `没找到想吃的，改选了${dish}` : `吃了${dish}`
        if (eventId === 'eat_at_canteen') return record(`在食堂${served}。`, details)
        const { appointment_id: appointmentId, partner_id: peerId } = args
        if (typeof appointmentId !== 'string' || typeof peerId !== 'string') return
        const peer = memory.roster().find(p => p.id === peerId)?.name ?? '同学'
        // The social ledger closes this same appointment just after consumption.
        // Use its idempotency key so the factual serving and the meeting stay one memory.
        return memory.recordEnvironment(student.id, { day, tick, locale, eventId,
          summary: `和${peer}在食堂一起用餐，我${served}。`,
          details: { ...details, appointmentId, appointmentDay: day, participantIds: [student.id, peerId], status: 'completed' } },
          `${appointmentId}:completed:${student.id}`)
      }
      case 'study_in_library': {
        const books = this.world.libraryBooks
        const request = requestText(args.book_title)
        const topic = requestText(args.topic)
        const choice = requestedItem(books, request || requestText(step.note))
        const own = /自带|自己带|私[有人]|无书|不借书/.test(request + ' ' + requestText(step.note)) ||
          (!choice && /笔记|讲义|课件|资料|作业|草图|教材|习题|论文/.test(request))
        if (own || (!request && !choice && topic)) {
          return record(`在图书馆${topic ? '整理了' + topic : '复习了自带的资料'}。`, { ...(topic && { topic }) })
        }
        const book = choice ?? books[(studentIds.indexOf(student.id) + day) % books.length]
        const substituted = !!request && !choice
        const text = book ? (substituted ? '没找到指定的书，改翻了' : '翻了') + `《${book}》` : '整理了笔记'
        return record(`在图书馆${text}${topic ? '，复习了' + topic : ''}。`,
          { ...(book && { book }), ...(topic && { topic }), ...(substituted && { substituted }) })
      }
      case 'drink_at_cafe': {
        const drink = typeof args.drink === 'string' ? args.drink : '热拿铁'
        const substituted = args.substituted === true
        return record(`在花房咖啡厅${substituted ? '没点到限定饮品，改点了' : '点了'}${drink}，坐了${step.slots * 10}分钟。`,
          { drink, ...(substituted && { substituted }) })
      }
      case 'jog_at_sports_field':
        return record(`沿操场跑道慢跑了${step.slots * 10}分钟。`, { minutes: step.slots * 10 })
    }
  }
}
