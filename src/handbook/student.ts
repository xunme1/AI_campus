import type { PublicLlmConfig } from '../../server/llm/config'
import type { PersonalMemoryView, RecordedChatCue } from '../shared/recordingContracts'
import { ReplayCampusBridge } from '../replayCampusBridge'
import type { StudentKernelSnapshot, WorldMeta } from '../shared/simContracts'
import type { StudentPersona } from '../shared/students'
import type { WebSocketCampusBridge } from '../wsCampusBridge'
import { element, errorText, feedback, providerOptions } from './controls'
import { modelSettings } from './models'

type Tab = 'schedule' | 'memory' | 'persona'
const tabs: readonly Tab[] = ['schedule', 'memory', 'persona']
const personaFields = ['personality', 'hobbies', 'habits', 'speakingStyle', 'bio', 'customNotes'] as const

function records(lines: { label: string; text: string; transcript?: { id: string; lines: string[] } }[],
    empty: string, openTranscripts?: Set<string | undefined>) {
  if (!lines.length) {
    const p = document.createElement('p')
    p.className = 'handbook-empty'
    p.textContent = empty
    return p
  }
  const ul = document.createElement('ul')
  ul.className = 'handbook-records'
  for (const row of lines) {
    const li = document.createElement('li')
    const small = document.createElement('small')
    small.textContent = row.label
    const p = document.createElement('p')
    p.textContent = row.text
    li.append(small, p)
    if (row.transcript?.lines.length) {
      const details = document.createElement('details')
      details.dataset.dialogue = row.transcript.id
      details.open = openTranscripts?.has(row.transcript.id) ?? false
      const summary = document.createElement('summary')
      summary.textContent = `查看原话（${row.transcript.lines.length}句）`
      const lines = document.createElement('ol')
      lines.className = 'dialogue-lines'
      for (const spoken of row.transcript.lines) {
        const line = document.createElement('li')
        line.textContent = spoken
        lines.append(line)
      }
      details.append(summary, lines)
      li.append(details)
    }
    ul.append(li)
  }
  return ul
}

function renderMemories(memory: PersonalMemoryView, locales: Map<string, string>, peers: readonly StudentKernelSnapshot[],
    boards?: ReturnType<ReplayCampusBridge['getBulletinBoards']>, spoken?: RecordedChatCue[]) {
  const heading = (title: string) => {
    const h = document.createElement('h3')
    h.textContent = title
    return h
  }
  const when = (tick: number, locale: string) => {
    const hour = String(Math.floor(tick / 6)).padStart(2, '0')
    return `${hour}:${String(tick % 6 * 10).padStart(2, '0')} · ${locales.get(locale) ?? locale}`
  }
  const panel = element('panel-memory')
  const open = new Set([...panel.querySelectorAll<HTMLDetailsElement>('details[open]')].map(d => d.dataset.dialogue))
  const boardOpen = panel.querySelector<HTMLDetailsElement>('.recorded-boards')?.open ?? false
  panel.replaceChildren(
    heading('今日见闻'), records([...memory.environmentMemories].reverse().map(m =>
      ({ label: when(m.tick, m.locale), text: m.summary })), '今天还没有校园见闻。'),
    heading('同学对话'), records([...memory.dialogueMemories].reverse().map(m => ({
      label: when(m.tick, m.locale) + ' · ' + m.peerIds.map(id => peers.find(p => p.id === id)?.name ?? id).join('、'),
      text: m.summary, transcript: m,
    })), '今天还没有对话记录。', open),
    heading('梦境手记'), records([...memory.dreamSummaries].reverse().map(d => ({
      label: `第 ${d.nightOfDay} 天夜里`,
      text: [d.summary, ...d.fuzzyHighlights.map(h => '· ' + h), ...d.unresolvedWishes.map(w => '还想做：' + w)].join('\n'),
    })), '过夜后会留下梦境。'))
  if (spoken?.length) {
    const lines = document.createElement('ol')
    lines.className = 'slot-dialogue'
    for (const cue of spoken) {
      const line = document.createElement('li')
      line.textContent = cue.speakerName + '：' + cue.text
      lines.append(line)
    }
    panel.prepend(heading('本帧对话原话'), lines)
  }
  if (boards) {
    const board = document.createElement('details')
    board.className = 'recorded-boards'
    board.open = boardOpen
    const label = document.createElement('summary')
    label.textContent = '此刻的校园公告'
    board.append(label, records(Object.values(boards).flat().map(post => ({
      label: `${post.boardId === 'lecture_bulletin' ? '教学楼' : '校园广场'} · ${post.authorName}`,
      text: `《${post.title}》\n${post.content}`,
    })), '公告栏现在是空的。'))
    panel.append(board)
  }
}

export function studentHandbook(signal: AbortSignal, locales: Map<string, string>) {
  const options = { signal }
  const personaForm = element<HTMLFormElement>('persona-form')
  const routing = element<HTMLFormElement>('routing-form')
  const provider = routing.elements.namedItem('provider') as HTMLSelectElement
  let remote: WebSocketCampusBridge | undefined
  let replay: ReplayCampusBridge | undefined
  let meta: WorldMeta | undefined
  let selected: StudentKernelSnapshot | undefined
  let students: readonly StudentKernelSnapshot[] = []
  let tab: Tab = 'schedule'
  let revision = 0
  let lastRead = -1
  let loadingMemory = false
  let scope = new AbortController()
  let config: PublicLlmConfig | undefined
  let personaKey = ''

  function showRouting(next: PublicLlmConfig) {
    config = next
    if (selected) providerOptions(provider, next.providers, next.studentProviders[selected.id] ?? '', '跟随默认服务')
    routing.hidden = false
  }
  const updateModels = modelSettings(signal, next => {
    showRouting(next)
    feedback('模型配置已保存')
  })

  const personaInput = (key: string) => personaForm.elements.namedItem(key) as HTMLInputElement | HTMLTextAreaElement
  function showPersona(persona: StudentPersona, reset: boolean) {
    const key = JSON.stringify(persona)
    if (!reset && key === personaKey) return
    personaKey = key
    for (const name of personaFields) {
      const field = personaInput(name)
      const value = name === 'hobbies' ? persona.hobbies.join('、') : persona[name] ?? ''
      if (reset || field.value === field.defaultValue) field.value = value
      field.defaultValue = value
    }
  }

  function resetScope() {
    scope.abort()
    scope = new AbortController()
    lastRead = -1
    loadingMemory = false
    personaKey = ''
    feedback('')
    element('panel-memory').textContent = '读取记忆中…'
    element('relationship-list').textContent = '读取关系中…'
    routing.hidden = true
  }

  function readConfig() {
    if (!remote || !selected) return
    const request = scope.signal
    void remote.request<PublicLlmConfig>('/api/llm/config', 'GET', undefined, request).then(result => {
      if (!request.aborted) showRouting(result)
    }).catch(error => { if (!request.aborted) feedback(errorText(error)) })
  }

  async function readMemory() {
    if ((!remote && !replay) || !selected || !meta || tab === 'schedule' || loadingMemory) return
    if (lastRead === revision) return
    lastRead = revision
    loadingMemory = true
    const request = scope.signal
    try {
      const m = replay ? replay.getStudentMemory(selected.id) :
        await remote!.request<PersonalMemoryView>('/api/students/' + selected.id + '/memory', 'GET', undefined, request)
      if (request.aborted || !m) return
      if (tab === 'memory') {
        const lines = replay?.getChatLinesInSlot() ?? []
        const studentId = selected.id
        const chats = new Set(lines.filter(line => line.speakerId === studentId).map(line => line.chatId))
        for (const chat of meta.activeChats ?? []) {
          if (chat.initiatorId === studentId || chat.responderId === studentId) chats.add(chat.id)
        }
        renderMemories(m, locales, students, replay?.getBulletinBoards(), lines.filter(line => chats.has(line.chatId)))
      }
      else element('relationship-list').replaceChildren(records(Object.values(replay ? replay.getRelationships()[selected.id] ?? {} : m.relationships).map(r => ({
        label: `${r.targetName} · ${r.tag} · 熟悉 ${r.familiarity} · 好感 ${r.affinity}`, text: r.memo,
      })), '暂时没有同学关系。'))
    } catch (error) {
      if (!request.aborted) element(tab === 'memory' ? 'panel-memory' : 'relationship-list').textContent = errorText(error)
    } finally {
      if (!request.aborted) {
        loadingMemory = false
        void readMemory() // Pick up a snapshot that arrived during this request.
      }
    }
  }

  function selectTab(next: Tab) {
    if (next === tab) return
    tab = next
    resetScope()
    for (const name of tabs) {
      const active = name === tab
      element('panel-' + name).hidden = !active
      const control = element('tab-' + name)
      control.setAttribute('aria-selected', String(active))
      control.tabIndex = active ? 0 : -1
    }
    if (tab === 'persona' && selected?.persona) {
      showPersona(selected.persona, true)
      readConfig()
    }
    const panel = element('panel-' + tab)
    panel.scrollTop = 0
    // Small screens scroll the whole handbook under a sticky tab bar.
    if (getComputedStyle(panel).overflowY === 'visible') panel.scrollIntoView({ block: 'start' })
    void readMemory()
  }
  for (const [index, name] of tabs.entries()) {
    const button = element('tab-' + name)
    button.addEventListener('click', () => selectTab(name), options)
    button.addEventListener('keydown', e => {
      const i = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[e.key]
      if (i === undefined) return
      e.preventDefault()
      const next = tabs[(i + tabs.length) % tabs.length]
      selectTab(next)
      element('tab-' + next).focus()
    }, options)
  }
  async function save(form: HTMLFormElement, write: () => Promise<void>) {
    const button = form.querySelector<HTMLButtonElement>('[type=submit]')!
    button.disabled = true
    const current = scope.signal
    try {
      await write()
      if (!current.aborted) feedback('已保存')
    } catch (error) {
      if (!current.aborted) feedback(errorText(error))
    } finally {
      button.disabled = false
    }
  }
  personaForm.addEventListener('submit', event => {
    event.preventDefault()
    if (!selected || !remote) return
    const id = selected.id
    const bridge = remote, request = scope.signal
    const patch = Object.fromEntries(personaFields.map(key => {
      const value = personaInput(key).value.trim()
      return [key, key === 'hobbies' ? value.split(/[、，,\n]/).map(s => s.trim()).filter(Boolean) : value]
    }))
    void save(personaForm, async () => {
      const result = await bridge.request<StudentPersona>('/api/students/' + id + '/persona', 'PATCH', patch, request)
      if (!request.aborted) showPersona(result, true)
    })
  }, options)
  routing.addEventListener('submit', event => {
    event.preventDefault()
    if (!selected || !remote || !config) return
    const id = selected.id
    const bridge = remote, request = scope.signal
    const binding = provider.value
    void save(routing, async () => {
      const next = await bridge.request<PublicLlmConfig>('/api/llm/config', 'GET', undefined, request)
      if (request.aborted) return
      if (binding) next.studentProviders[id] = binding
      else delete next.studentProviders[id]
      const result = await bridge.request<PublicLlmConfig>('/api/llm/config', 'PUT', next, request)
      if (!request.aborted) showRouting(result)
    })
  }, options)
  signal.addEventListener('abort', () => scope.abort(), { once: true })

  return (bridge: WebSocketCampusBridge | ReplayCampusBridge | undefined, next: WorldMeta | undefined,
    id: string, peers: readonly StudentKernelSnapshot[]) => {
    const student = peers.find(p => p.id === id)
    const changed = (replay ?? remote) !== bridge || selected?.id !== student?.id
    const changedProvider = selected?.providerId !== student?.providerId
    if (next !== meta) revision++
    replay = bridge instanceof ReplayCampusBridge ? bridge : undefined
    remote = bridge instanceof ReplayCampusBridge ? undefined : bridge
    selected = student
    students = peers
    meta = next
    updateModels(remote, peers)
    if (changed) {
      resetScope()
      for (const name of personaFields) personaInput(name).readOnly = !!replay
      personaForm.querySelector<HTMLButtonElement>('button')!.hidden = !!replay
    }
    personaForm.hidden = !student?.persona
    const banner = element('thinking-banner')
    banner.hidden = !next || next.barrierStatus !== 'planning'
    if (next && !banner.hidden) {
      const names = peers.filter(p => next.thinkingAgentIds?.includes(p.id)).map(p => p.name)
      banner.textContent = next.barrierSummary || (names.join('、') || '同学们') + '正在思考接下来的安排…'
    }
    if (tab === 'persona' && student?.persona) {
      showPersona(student.persona, changed)
      if (changed || changedProvider) readConfig()
    }
    void readMemory()
  }
}
