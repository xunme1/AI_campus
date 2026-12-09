import { campusEventRegistry, type OpenAIFunctionTool } from '../../src/events'
import type { StudentPersona } from '../../src/shared/students'
import type { PlannerContext, ScheduleStep } from '../../src/shared/simContracts'
import type { StudentMemory } from '../memoryStore'
import type { Relationship } from '../relationships'
import type { PublicWorldState } from '../worldState'
import type { ChatMessage } from './client'

type PersonalMemory = Pick<StudentMemory, 'todaySchedule' | 'environmentMemories' | 'dialogueMemories' | 'dreamSummaries'>
type Relationships = Record<string, Relationship>

export interface PlanningInput extends PlannerContext {
  persona: StudentPersona
  schedule: ScheduleStep[]
  memory: PersonalMemory
  relationships: Relationships
  world: PublicWorldState
}

interface DreamInput {
  persona: StudentPersona
  day: number
  memory: PersonalMemory
  relationships: Relationships
}

const WEATHER_ZH: Record<string, string> = {
  clear: '晴朗',
  cloudy: '多云',
  rain: '下雨',
  snow: '下雪',
}

const STATUS_ZH: Record<string, string> = {
  completed: '已完成',
  active: '进行中',
  planned: '已排定',
  cancelled: '已取消',
}

const clock = (tick: number) => [Math.floor(tick / 6), (tick % 6) * 10].map(n => String(n).padStart(2, '0')).join(':')
const section = (label: string, body: string) => `【${label}】\n${body}`

function dormLabel(dorm: string): string {
  const match = /^home_0?(\d+)$/.exec(dorm)
  return match ? `宿舍${100 + Number(match[1])}` : dorm
}

function localeNameOf(input: PlanningInput, id: string): string {
  return input.topology.locales.find(place => place.id === id)?.name ?? id
}

/**
 * Core persona & behavioral system prompt.
 * Structured in three clear layers: identity/personality, natural college-life rhythm,
 * and concise student-speech constraints (no raw sprite JSON, no robotic prose).
 */
export function buildStudentSystemPrompt(p: StudentPersona): string {
  const identity = [
    `你是镜湖大学的在读大学生${p.name}（${p.gender}，${p.major}），住在${dormLabel(p.dorm)}（${p.dorm}），平时大约 ${clock(p.wakeTick)} 起床。`,
    `- 性格：${p.personality}`,
    `- 爱好：${p.hobbies.join('、')}`,
    `- 习惯：${p.habits}`,
    `- 说话风格：${p.speakingStyle}`,
    `- 近期状态：${p.bio}`,
    ...(p.customNotes ? [`- 补充设定：${p.customNotes}`] : []),
  ].join('\n')

  const rhythm = [
    '- 像真实的大学生一样顺着体力、饿不饿、天气、课表和当下心情安排生活，不需要像打卡机器一样强行把一整天排满；留出空档很自然，忙完再想下一步。',
    '- 一切判断、感慨和决定都必须基于你亲身经历过的事、真实看过的公告/菜单/课表以及现有同学关系，不要凭空编造没发生过的事情。',
  ].join('\n')

  const voice = [
    '- 始终用第一人称、自然松弛的校园口语，像平时随口念叨或给朋友发短消息。',
    '- 气泡、日程备注（note）和改计划理由（reason）要简短精炼，控制在 8～25 字以内（最多不超过 30 字），禁止写成长段说明文。',
    '- 不要在口语备注里出现英文事件 ID、帧数编号或“我将执行某任务”这类机械表述。',
  ].join('\n')

  return [
    section('你的身份与性格', identity),
    section('日常行为准则', rhythm),
    section('说话与输出要求', voice),
  ].join('\n\n')
}

function formatRelationships(relationships: Relationships): string {
  const list = Object.values(relationships)
  if (!list.length) return '暂无特别记录。'
  return list
    .map(({ targetId, targetName, affinity, familiarity, tag, memo }) =>
      `- ${targetName} (${targetId})｜${tag}｜熟度 ${familiarity} / 好感 ${affinity >= 0 ? `+${affinity}` : affinity}｜${memo}`)
    .join('\n')
}

function formatScheduleSteps(input: PlanningInput, steps: readonly ScheduleStep[]): string {
  if (!steps.length) return '当前没有待执行的已排日程。'
  return steps
    .map(step => {
      const place = `${localeNameOf(input, step.locale)}(${step.locale})`
      const target = step.args.target_locale ? ` -> ${localeNameOf(input, String(step.args.target_locale))}(${String(step.args.target_locale)})` : ''
      const note = step.note ? `｜备注：${step.note}` : ''
      return `- [${step.startTick}..${step.endTick}] ${clock(step.startTick)}–${clock(step.endTick)}｜${place}｜${step.eventId}${target}${note}`
    })
    .join('\n')
}

function formatMemorySchedule(steps: PersonalMemory['todaySchedule']): string {
  if (!steps.length) return '暂无日程记录。'
  return steps
    .map(step => {
      const status = STATUS_ZH[step.status] ?? step.status
      const extra = step.reason ? `｜原因：${step.reason}` : step.note ? `｜${step.note}` : ''
      return `- ${clock(step.startTick)}–${clock(step.endTick)}（${status}）${step.locale} · ${step.eventId}${extra}`
    })
    .join('\n')
}

function formatEnvironmentMemories(items: PersonalMemory['environmentMemories']): string {
  if (!items.length) return '今天还没有特别记录的经历。'
  return items.map(item => `- ${clock(item.tick)} @ ${item.locale}：${item.summary}`).join('\n')
}

function formatDialogueMemories(items: PersonalMemory['dialogueMemories'], includeVerbatim = false): string {
  if (!items.length) return '暂无交谈记录。'
  return items
    .map(item => {
      const base = `- ${clock(item.tick)} @ ${item.locale}（对象：${item.peerIds.join('、')}）：${item.summary}`
      if (!includeVerbatim || !item.lines.length) return base
      return `${base}\n  原话片段：${item.lines.join(' / ')}`
    })
    .join('\n')
}

function formatDreamSummaries(dreams: PersonalMemory['dreamSummaries']): string {
  const recent = dreams.slice(-3)
  if (!recent.length) return '暂无往日梦境回忆。'
  return recent
    .map(dream => {
      const parts = [`- 第 ${dream.nightOfDay} 天夜里的模糊回忆：${dream.summary}`]
      if (dream.fuzzyHighlights.length) parts.push(`  印象碎片：${dream.fuzzyHighlights.join('；')}`)
      if (dream.unresolvedWishes.length) parts.push(`  还没顾上做的事：${dream.unresolvedWishes.join('；')}`)
      return parts.join('\n')
    })
    .join('\n')
}

function walkingGuide(input: PlanningInput): string {
  const { topology, currLocale } = input
  const fromHere = topology.locales
    .filter(place => place.id !== currLocale)
    .map(place => {
      const cost = topology.slots_10min[currLocale]?.[place.id]
      return `${place.name}(${place.id}): ${Number.isInteger(cost) ? `${cost}帧` : '不可达'}`
    })
    .join('，')
  const ids = topology.locales.map(place => place.id)
  const rows = topology.locales.map(place =>
    `${place.id} (${place.name}): ${ids.map(to => topology.slots_10min[place.id]?.[to] ?? '×').join(' ')}`)
  return [
    `从你现在所在的 ${localeNameOf(input, currLocale)}(${currLocale}) 出发：${fromHere}`,
    `全校园地点间步行帧数速查（单位：10 分钟/帧，列序：${ids.join(' ')}）：`,
    ...rows,
  ].join('\n')
}

function eventMenu(): string {
  return campusEventRegistry.listAll().map(event => {
    const { timing, scope } = event
    const duration = timing.kind === 'fixed' ? `固定 ${timing.slots} 帧` : timing.kind === 'bounded'
      ? `可变 args.slots=${timing.minSlots}～${timing.maxSlots}` : timing.description
    const places = scope.kind === 'locales' ? scope.locales.join('、') : '任意地点'
    const params = Object.entries(event.parameters ?? {}).map(([key, p]) =>
      `${key}(${p.enum?.join('|') ?? p.type}${p.required ? '，必填' : ''})`)
    return `- ${event.id}（${event.name}）｜地点：${places}｜耗时：${duration}${params.length ? `｜参数：${params.join(' ')}` : ''}`
  }).join('\n')
}

function nextWindow(input: PlanningInput): string {
  const anchor = input.schedule.find(step => step.startTick > input.currTick)
  if (!anchor) {
    return `从第 ${input.currTick} 帧（${clock(input.currTick)}）起目前没有后续既定安排，可以只规划接下来 1～3 小时的自然片段，后面留白。`
  }
  const available = anchor.startTick - input.currTick
  const travel = input.topology.slots_10min[input.currLocale]?.[anchor.locale]
  const travelHint = Number.isInteger(travel) && travel > 0 ? `（从当前地点过去需要 ${travel} 帧）` : ''
  return `从第 ${input.currTick} 帧（${clock(input.currTick)}）到第 ${anchor.startTick} 帧（${clock(anchor.startTick)}）共有 ${available} 帧空档。届时你排了在 ${localeNameOf(input, anchor.locale)}(${anchor.locale}) 执行 ${anchor.eventId}${travelHint}，请留足路程，或先用工具调整/取消它。`
}

export type DecisionMoment = 'wake' | 'gap'

export const missingToolFeedback = '回复中缺少日程工具调用（请提供工具名与参数）。'

export function invalidReplyReminder(issue: string): string {
  return `${issue} 请按工具定义修正参数后重新调用；如无法使用原生工具，请直接回复 {"name":"工具名","arguments":{...}}。`
}

export function openWindowReminder(input: PlanningInput, issue?: string): string {
  return [
    issue,
    nextWindow(input),
    section('当前已确定的安排', formatScheduleSteps(input, input.schedule)),
    '眼前的空档还没有安排动作，请调用 plan_schedule_segment 提交从当前帧开始的日程片段。',
  ].filter(Boolean).join('\n\n')
}

export function buildPlanningPrompt(input: PlanningInput, moment: DecisionMoment = 'gap'): string {
  const { student, currTick, currLocale, memory, world } = input
  const weather = WEATHER_ZH[input.weather] ?? input.weather
  const opening = moment === 'wake'
    ? '新的一天开始了，刚醒过来。顺着昨夜记得的事、今天的课表和现在的精神状态，想想上午或接下来先做什么（不用硬塞满一整天）。'
    : '刚忙完手头的事，接下来有一段空档。感受一下现在的体力和肚子饿不饿，看看天气和后面的安排，再决定去哪儿。'

  const nowLines = [
    `- 时间：第 ${input.day} 天 ${clock(currTick)}（第 ${currTick} 帧 / 共 144 帧，每帧 10 分钟）`,
    `- 位置：${localeNameOf(input, currLocale)}（${currLocale}）｜你的宿舍：${localeNameOf(input, student.dorm)}（${student.dorm}）`,
    `- 天气：${weather} ｜ 精力：${Math.round(student.energy)}/100（越低越困）｜ 饥饿：${Math.round(student.hunger)}/100（越高越饿，超过 65 通常该吃点东西）`,
    ...(input.nearbyAgentIds?.length ? [`- 同处此地的同学：${input.nearbyAgentIds.join('、')}`] : []),
    ...(input.interruptedTrip ? [`- 未走完的路：原定从 ${input.interruptedTrip.fromLocale} 前往 ${input.interruptedTrip.targetLocale}，还剩 ${input.interruptedTrip.remainingSlots} 帧（需先执行 resume_move）`] : []),
    ...(input.requestedDestination ? [`- 此刻想去看看的地方：${localeNameOf(input, input.requestedDestination)}（${input.requestedDestination}）`] : []),
  ].join('\n')

  const classes = world.timetable.filter(course => course.targetStudentIds.includes(student.id))
  const timetableBody = classes.length
    ? [
      ...classes.map(course =>
        `- ${clock(course.startTick)}–${clock(course.endTick)}（第 ${course.startTick}～${course.endTick} 帧）《${course.courseName}》｜主题：${course.topic}｜任课：${course.instructor}｜地点：教学楼 (${course.locale})`),
      '说明：课表是软约束。平时你会提前动身去上课；如果确实太累、太饿或有更想做的安排，也可以迟到或缺席，在备注里用自己的话简短嘀咕一句理由即可。',
    ].join('\n')
    : '今天没有你的固定课程，时间比较自由。'

  const cancelled = memory.todaySchedule.filter(step => step.status === 'cancelled')
  const boards = Object.entries(world.bulletinBoards)
    .map(([boardId, posts]) => `- ${boardId}：${posts.length ? posts.map(post => `《${post.title}》`).join('、') : '暂时空白'}（走过去执行 read_bulletin_board 可看全文）`)
    .join('\n')
  const publicInfo = [
    `- 食堂今日菜品：早餐[${world.dailyMenu.breakfast.join('、')}]；午餐[${world.dailyMenu.lunch.join('、')}]；晚餐[${world.dailyMenu.dinner.join('、')}]`,
    `- 图书馆书架可见书目：${world.libraryBooks.join('、')}`,
    '- 校园公告栏标题：',
    boards,
  ].join('\n')

  const rules = [
    '1. 调用工具从当前帧开始安排连续片段，建议一次规划 1～3 小时或衔接至下堂课、饭点、既定安排（不必填满到 24:00）；每步须满足 endTick = startTick + slots 且 <= 144。',
    '2. 切换地点前必须从原地点发起 move_to（耗时严格照 slots_10min 填写）；若有未走完的中断行程，第一步必须先执行 resume_move。',
    `3. 傍晚/深夜记得预留回自己宿舍（${student.dorm}）和 sleep_in_dorm 的时间，别在外面熬通宵。`,
    '4. 修改或取消尚未开始的未来安排时，请给出简短自然的 reason；修改完如果眼前仍是空档，请接着调用 plan_schedule_segment 补上。',
    '5. 若当前模型接口不支持原生 tool_calls，请直接输出单个 JSON：{"name":"工具名","arguments":{...}}。',
  ].join('\n')

  return [
    opening,
    section('此刻状态', nowLines),
    section('今日课程表', timetableBody),
    section('眼前的空档', nextWindow(input)),
    section('已有日程', formatScheduleSteps(input, input.schedule)),
    ...(cancelled.length ? [section('今天取消过的安排', formatMemorySchedule(cancelled))] : []),
    section('今天亲历的事', formatEnvironmentMemories(memory.environmentMemories)),
    ...(memory.dialogueMemories.length ? [section('今天的交谈', formatDialogueMemories(memory.dialogueMemories))] : []),
    ...(memory.dreamSummaries.length ? [section('昨夜与近期的梦', formatDreamSummaries(memory.dreamSummaries))] : []),
    section('我和同学', formatRelationships(input.relationships)),
    section('校园公开信息', publicInfo),
    section('可安排行动', eventMenu()),
    section('步行耗时 slots_10min', walkingGuide(input)),
    section('日程与工具规则', rules),
  ].join('\n\n')
}

export function buildDreamPrompts({ persona, day, memory, relationships }: DreamInput): ChatMessage[] {
  const system = [
    buildStudentSystemPrompt(persona),
    section('此刻正在做梦（记忆压缩与关系整理）', [
      '夜深了，你已经睡着。请把刚过去这一天的零碎日程、见闻和对话自然沉淀成一段带着朦胧感的第一人称回忆：保留情绪、氛围和真正留有印象的片段，不要像流水账一样逐帧复盘，也不要逐字照抄对话。',
      '同时轻轻梳理一下今天真正打过交道、聊过天的同学印象（更新关系备忘）。没有互动过的同学不要硬写进 relationshipUpdates。',
      '请只返回一个合法 JSON 对象，不要加 Markdown 代码块或多余解释，格式如下：',
      '{"dreamSummary":"40～90字第一人称朦胧回忆","fuzzyHighlights":["印象短句1","印象短句2"],"unresolvedWishes":["明天还想做的小事（可空数组）"],"relationshipUpdates":[{"peerId":"student_xx","affinityDelta":2,"familiarityDelta":2,"tag":"可选新标签","memo":"一句简短真诚的新印象"}]}',
      '约束：fuzzyHighlights 必须 2～4 条；unresolvedWishes 0～2 条；affinityDelta 建议在 -15 到 +15 之间；今天没和任何同学互动时 relationshipUpdates 返回 []。',
    ].join('\n')),
  ].join('\n\n')

  const user = [
    section(`刚过去的第 ${day} 天`, '以下是今天留下的原始片段，请在睡梦中把它们柔化压缩：'),
    section('今日日程与执行情况', formatMemorySchedule(memory.todaySchedule)),
    section('亲身经历与环境互动', formatEnvironmentMemories(memory.environmentMemories)),
    section('今天的交谈记录', formatDialogueMemories(memory.dialogueMemories, true)),
    section('睡前对同学的印象', formatRelationships(relationships)),
  ].join('\n\n')

  return [{ role: 'system', content: system }, { role: 'user', content: user }]
}

const tick = { type: 'integer', minimum: 0, maximum: 144 }
const step = {
  type: 'object', additionalProperties: false,
  properties: {
    startTick: tick, endTick: tick, slots: { type: 'integer', minimum: 1, maximum: 144 },
    locale: { type: 'string', description: '开始此步时所在的地点 ID' },
    eventId: { type: 'string', description: '事件 ID（见可安排行动清单）' },
    args: { type: 'object', description: '事件参数；可变时长事件需包含整数 slots' },
    note: { type: 'string', description: '简短自然的第一人称学生口语备注（8～25字）' },
  },
  required: ['startTick', 'endTick', 'slots', 'locale', 'eventId', 'args'],
}
const reason = { type: 'string', minLength: 1, description: '简短自然的改计划理由（学生口语）' }
const target = { ...tick, description: '要修改或取消的原步骤起始帧（必须尚未开始）' }

function tool(name: string, description: string, properties: Record<string, unknown>): OpenAIFunctionTool {
  return { type: 'function', function: { name, description, parameters: {
    type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
  } } }
}

export const SCHEDULE_TOOLS = [
  tool('plan_schedule_segment', '从当前帧起插入一段连续日程（通常覆盖 1～3 小时或直到下一个既定节点，不必填满全天）。', {
    steps: { type: 'array', items: step, minItems: 1 },
  }),
  tool('modify_schedule_step', '原子修改一条尚未开始的未来日程步骤。', { startTick: target, step, reason }),
  tool('cancel_schedule_step', '原子取消一条尚未开始的未来日程步骤。', { startTick: target, reason }),
]

export function jsonToolInstructions(tools: OpenAIFunctionTool[]) {
  return '请直接输出单个 JSON 对象表示一次工具调用，格式为 {"name":"工具名","arguments":{...}}，不要输出额外说明文字。可选工具：\n' + JSON.stringify(tools)
}
