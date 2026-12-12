import type { DecisionEntry, StudentGoal, StudentKernelSnapshot } from '../shared/simContracts'
import { element, tickTime } from './controls'

const statuses = { pending: '待完成', active: '进行中', completed: '已完成', expired: '已过期' }
const sources = { rule: '本地规则', model: '模型决策', fallback: '本地回退', manual: '手动指令' }
const triggers = { auto: '自动偶遇', manual: '手动偶遇', scheduled: '日程搭话' }

function node<T extends keyof HTMLElementTagNameMap>(tag: T, text: string, className?: string) {
  const el = document.createElement(tag)
  el.textContent = text
  if (className) el.className = className
  return el
}

function goalRow(goal: StudentGoal, locales: Map<string, string>) {
  const row = document.createElement('li')
  row.dataset.status = goal.status
  const header = node('div', '', 'inspector-title')
  const kind = goal.kind === 'primary' ? '主要目标' : '临时目标'
  header.append(node('small', kind + ' · ' + (locales.get(goal.locale) ?? goal.locale)),
    node('span', statuses[goal.status], 'goal-status'))
  row.append(header, node('strong', goal.title), node('p', goal.reason))
  return row
}

function decisionRow(entry: DecisionEntry, peer?: string) {
  const row = document.createElement('li')
  const details = document.createElement('details')
  const summary = document.createElement('summary')
  summary.append(node('time', tickTime(entry.tick)), node('strong', entry.title), node('span', entry.reason))
  details.append(summary)

  const fields = node('dl', '', 'decision-fields')
  function field(label: string, value?: string) {
    if (value) fields.append(node('dt', label), node('dd', value))
  }
  field('决策来源', sources[entry.source])
  if (entry.trigger) field('触发方式', triggers[entry.trigger])
  field('相关同学', peer)
  if (entry.score !== undefined) {
    const score = node('dl', '', 'decision-score')
    for (const { label, value } of entry.factors ?? []) {
      const sign = value > 0 && label !== '基础意愿' ? '+' : ''
      score.append(node('dt', label), node('dd', sign + value, value < 0 ? 'decrease' : ''))
    }
    score.append(node('dt', '最终意愿'), node('dd', entry.score + ' / 100'))
    details.append(score)
  }
  field('参考记忆', entry.memories?.join('\n'))
  field('相关目标', entry.goals?.join('\n'))
  field('回退说明', entry.fallback)
  field('最终选择', entry.result)
  details.append(fields)
  row.append(details)
  return row
}

/** Reuse the unchanged prefix so an open explanation keeps focus as the clock advances. */
export function decisionPanel(locales: Map<string, string>) {
  const goalList = element('goal-list')
  const log = element('decision-log')
  let studentId: string | undefined
  let previous: string[] = []
  return (student: StudentKernelSnapshot, peers: readonly StudentKernelSnapshot[], replay: boolean) => {
    const goals = student.goals ?? []
    const complete = goals.filter(g => g.status === 'completed').length
    element('goal-progress').textContent = goals.length ? `已完成 ${complete} / ${goals.length}` : ''
    goalList.replaceChildren(...goals.map(g => goalRow(g, locales)))
    if (!goals.length) goalList.append(node('li',
      replay && !student.goals ? '这份录像未记录目标。' : '今天还没有制定目标。', 'handbook-empty'))

    const entries = student.decisionLog ?? []
    element('decision-count').textContent = entries.length ? entries.length + ' 条' : ''
    if (student.id !== studentId || !previous.length || !entries.length) {
      studentId = student.id
      previous = []
      log.replaceChildren()
    }
    if (!entries.length) {
      log.append(node('li', replay && !student.decisionLog ? '这份录像未记录决策。' : '今天还没有新的决策。', 'handbook-empty'))
      return
    }
    // A replay seek can shorten the log or replace entries at the same clock time.
    const names = new Map(peers.map(p => [p.id, p.name]))
    const keys = entries.map(e => JSON.stringify([e, e.peerId && names.get(e.peerId)]))
    let shared = 0
    while (shared < previous.length && keys[shared] === previous[shared]) shared++
    while (log.childElementCount > shared) log.firstElementChild!.remove()
    for (const entry of entries.slice(shared)) log.prepend(decisionRow(entry, entry.peerId && names.get(entry.peerId)))
    previous = keys
  }
}
