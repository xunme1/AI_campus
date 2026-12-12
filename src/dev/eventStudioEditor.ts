import { SLOT_MINUTES } from '../shared/simContracts'
import { hobbyActions } from '../shared/hobbies'
import type { CampusLocale } from '../campusRoutes'
import { EventRegistry } from '../events/registry'
import type { EventCategory, EventDefinition, EventEffects, EventParamSpec, EventScope, EventTiming } from '../events/types'
import { poseOf, type PoseKind } from '../renderer/hd2d/villagerPose'
import { formatEventSource, POSE_KINDS } from './eventSource'
import { previewBubble } from './studioBubble'
import { studioIcon } from './studioIcons'

type Definition = EventDefinition<any>
type Source = 'builtin' | 'custom' | 'new'

interface EditorHooks {
  onPreview(event: Definition): void
  onSaved(event: Definition, previousId: string | undefined, stillEditing: boolean): void
  onDeleted(id: string, stillEditing: boolean): void
  onDraft(): void
  notify(message: string, error?: boolean): void
  hasEvent(id: string): boolean
  definitionPath(event: Definition): string
}

const categoryOptions: Record<EventCategory, string> = {
  basic: '基础', solo: '单人', social: '社交', group: '多人', world: '世界',
}
const effectFields = {
  energyDeltaPerSlot: '每帧精力', hungerDeltaPerSlot: '每帧饥饿度',
  energyDeltaOnFinish: '完成时精力', hungerDeltaOnFinish: '完成时饥饿度',
} as const
type EffectKey = keyof typeof effectFields
const poseVerbs: Record<PoseKind, string> = {
  ...hobbyActions,
  stand: '站立', eat: '吃饭', drink: '喝咖啡', read: '阅读', write: '写作', tend: '整理',
  medic: '包扎', craft: '制作', cook: '做饭', wash: '洗手', carry: '搬运', buy: '购买',
  rest: '歇脚', sleep: '睡觉', play: '演奏', water: '浇花', post: '张贴海报', gaze: '眺望',
  knit: '编织', busy: '忙碌', belly: '捂肚子', cover: '掩面', sitGround: '坐下', lie: '躺下',
}
const paramTypes: EventParamSpec['type'][] = ['string', 'integer', 'number', 'boolean', 'array']
const customPath = 'src/events/catalog/custom.ts'
const toolRegistry = new EventRegistry()

function freshDraft(): Definition {
  return {
    id: '', name: '', description: '', category: 'solo', status: 'draft',
    scope: { kind: 'global' }, timing: { kind: 'fixed', slots: 1 }, interruptible: true,
    visual: { verb: '', visualNotes: '' },
  }
}

function section(title: string, fields: string, open = false) {
  return `<details class="editor-section" ${open ? 'open' : ''}><summary><span>${title}</span></summary><fieldset class="editor-fields">${fields}</fieldset></details>`
}

function field(label: string, inner: string, wide = false) {
  return `<label class="field${wide ? ' field-wide' : ''}"><span>${label}</span>${inner}</label>`
}

function toggle(name: string, label: string) {
  return `<label class="check-field"><input type="checkbox" name="${name}"><span>${label}</span></label>`
}

function makeOptions(select: HTMLSelectElement, options: readonly (readonly [string, string])[]) {
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)))
}

function errMessage(error: unknown) {
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

function localeMatch(rule: string, id: string) {
  return rule.endsWith('*') ? id.startsWith(rule.slice(0, -1)) : rule === id
}

/** A local working copy keeps typing, copying, and previewing independent of catalog writes. */
export function createEventStudioEditor(host: HTMLElement, locales: readonly CampusLocale[], hooks: EditorHooks) {
  host.innerHTML = `
    <header class="editor-head">
      <div><h2>注册编辑器</h2><span class="editor-mode"></span></div>
      <button class="editor-copy" type="button">${studioIcon('copy', 14)}复制为新事件</button>
    </header>
    <form class="editor-form" autocomplete="off">
      ${section('基本信息', `
        <div class="field-grid">
          ${field('事件 ID', '<input name="id" required pattern="[a-z][a-z0-9_]*" spellcheck="false" placeholder="sketch_by_lake" title="以小写字母开头，仅含小写字母、数字与下划线">')}
          ${field('事件名称', '<input name="name" required placeholder="在镜湖边写生">')}
          ${field('类别', '<select name="category"></select>')}
          ${field('状态', '<select name="status"><option value="draft">草稿 · draft</option><option value="ready">就绪 · ready</option></select>')}
          ${field('事件描述', '<textarea name="description" rows="2" placeholder="角色在什么情境下执行这项行动？"></textarea>', true)}
        </div>`, true)}
      ${section('作用域与道具', `
        ${field('触发范围', '<select name="scopeKind"><option value="global">全校园 · global</option><option value="locales">指定地点 · locales</option></select>')}
        <div data-local-only>
          <div class="field"><span id="locale-label">可用地点</span><div class="editor-checks" role="group" aria-labelledby="locale-label" data-locales></div></div>
          <div class="field"><span id="props-label">所需道具</span><div class="editor-checks" role="group" aria-labelledby="props-label" data-props></div></div>
        </div>
        ${field('动作锚点 · propAnchor', '<select name="propAnchor"></select>')}
        ${toggle('requireOtherAgent', '需要同地点有其他角色')}
      `)}
      ${section('时间与中断', `
        ${field('耗时规则', '<select name="timingKind"><option value="fixed">固定帧数 · fixed</option><option value="bounded">帧数区间 · bounded</option></select>')}
        <div data-fixed>${field('帧数', '<input type="number" name="slots" min="1" step="1" value="1" required>')}</div>
        <div data-bounded class="field-grid">
          ${field('最少帧数', '<input type="number" name="minSlots" min="1" step="1" value="1" required>')}
          ${field('最多帧数', '<input type="number" name="maxSlots" min="1" step="1" value="4" required>')}
        </div>
        <p class="field-note" data-time-hint></p>
        ${toggle('interruptible', '允许中途打断')}
      `)}
      ${section('函数调用参数', `
        <div data-parameters></div>
        <button type="button" class="editor-add" data-add-parameter>${studioIcon('plus', 14)}添加参数</button>
        <p class="field-note">区间事件由注册中心自动添加整数参数 <code>slots</code>。</p>
      `)}
      ${section('精力与饥饿度', `
        <div class="field-grid">${Object.entries(effectFields).map(([key, label]) =>
          field(label, `<input type="number" step="any" name="${key}" placeholder="0">`)).join('')}</div>
      `)}
      ${section('角色画面表现', `
        <div class="field-grid">
          ${field('动作词 · verb', '<input name="verb" required placeholder="阅读、睡觉、张贴海报…">')}
          ${field('期望姿势 · poseHint', '<select name="poseHint"></select>')}
        </div>
        <p class="pose-readout" aria-live="polite"></p>
        ${field('头顶气泡 · bubbleTemplate', '<input name="bubbleTemplate" placeholder="正在读《{book_title}》…">')}
        ${field('画面说明 · visualNotes', '<textarea name="visualNotes" rows="3" placeholder="描述角色的站位、朝向、动作节奏、特效与同伴反应，供 AI 实现动画和 handlers。"></textarea>')}
      `)}
      <div class="editor-actions">
        <button type="button" class="primary" data-action="preview">${studioIcon('play', 15)}触发预览</button>
        <button type="submit" class="save">${studioIcon('save', 15)}保存到代码库</button>
        <button type="button" data-action="ai">${studioIcon('spark', 15)}复制 AI 开发指令</button>
        <button type="button" data-action="code">${studioIcon('code', 15)}查看 Schema / 代码</button>
        <button type="button" class="danger" data-action="delete">${studioIcon('trash', 14)}删除事件</button>
      </div>
    </form>
    <dialog class="editor-dialog" aria-labelledby="dialog-title">
      <div class="dialog-head"><h2 id="dialog-title"></h2><button type="button" data-close>关闭</button></div>
      <div data-dialog-body></div>
    </dialog>`

  const form = host.querySelector<HTMLFormElement>('form')!
  const dialog = host.querySelector<HTMLDialogElement>('dialog')!
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement
  const select = (name: string) => form.elements.namedItem(name) as HTMLSelectElement
  const params = find('[data-parameters]')
  const copyButton = find<HTMLButtonElement>('.editor-copy')
  const saveButton = find<HTMLButtonElement>('.save')
  const deleteButton = find<HTMLButtonElement>('[data-action="delete"]')
  const paramMetadata = new WeakMap<HTMLElement, EventParamSpec>()
  let base: Definition = freshDraft()
  let source: Source = 'new'
  let suggestedVerb = ''
  let displayedBubble = ''
  let busy = false
  let formVersion = 0

  makeOptions(select('category'), Object.entries(categoryOptions))
  makeOptions(select('poseHint'), [['', '跟随动作词'], ...POSE_KINDS.map(kind => [kind, `${poseVerbs[kind]} · ${kind}`] as const)])

  function checkedValues(selector: string): string[] {
    return Array.from(find(selector).querySelectorAll<HTMLInputElement>('input:checked'), item => item.value)
  }

  function addCheck(container: HTMLElement, value: string, label: string, checked: boolean) {
    const choice = document.createElement('label')
    choice.className = 'check-field'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = checked
    box.value = value
    choice.title = value
    choice.append(box, document.createTextNode(label))
    container.append(choice)
  }

  function loadLocales(scope: EventScope) {
    const container = find('[data-locales]')
    const rules = scope.kind === 'locales' ? scope.locales : []
    container.replaceChildren()
    const options = new Map([['home_*', 'home_*（全部宿舍）'], ...locales.map(l => [l.id, l.name] as const)])
    for (const rule of rules) if (!options.has(rule)) options.set(rule, rule)
    for (const [id, label] of options) addCheck(container, id, label, rules.includes(id))
  }

  function refreshProps(anchor: string, chosen: readonly string[], retainKeywords = false) {
    const global = select('scopeKind').value === 'global'
    find('[data-local-only]').hidden = global
    const selected = checkedValues('[data-locales]')
    const eligible = global ? locales : locales.filter(l => selected.some(rule => localeMatch(rule, l.id)))
    const props = new Map(eligible.flatMap(l => l.props.map(p => [p.id, p.name] as const)))
    const matches = (term: string) => [...props.keys()].some(id => id.includes(term))
    for (const term of [...chosen, anchor]) {
      if (term && !props.has(term) && (retainKeywords || matches(term))) props.set(term, `${term}（关键词）`)
    }
    const container = find('[data-props]')
    container.replaceChildren()
    if (!props.size) {
      const hint = document.createElement('small')
      hint.className = 'field-note'
      hint.textContent = selected.length ? '此地点没有登记道具。' : '请先选择地点。'
      container.append(hint)
    }
    for (const [id, label] of props) addCheck(container, id, label, chosen.includes(id))
    makeOptions(select('propAnchor'), [['', '使用地点落点'], ...props])
    select('propAnchor').value = props.has(anchor) ? anchor : ''
  }

  function addParameter(key = '', spec: EventParamSpec = { type: 'string', description: '' }) {
    const row = document.createElement('div')
    row.className = 'parameter-row'
    row.innerHTML = `<div class="field-grid">
      ${field('参数名', '<input data-key required pattern="[a-zA-Z_][a-zA-Z0-9_]*" spellcheck="false" placeholder="book_title">')}
      ${field('类型', '<select data-type></select>')}
      ${field('参数说明', '<input data-description placeholder="这项参数代表什么？">', true)}
    </div><div class="parameter-controls">
      <label class="check-field"><input data-required type="checkbox">必填</label>
      <button type="button" data-remove aria-label="移除此参数">${studioIcon('trash', 13)}移除</button></div>`
    row.querySelector<HTMLInputElement>('[data-key]')!.value = key
    row.querySelector<HTMLInputElement>('[data-description]')!.value = spec.description
    row.querySelector<HTMLInputElement>('[data-required]')!.checked = !!spec.required
    const type = row.querySelector<HTMLSelectElement>('select')!
    makeOptions(type, paramTypes.map(t => [t, t]))
    type.value = spec.type
    row.querySelector('button')!.hidden = source === 'builtin'
    paramMetadata.set(row, spec)
    params.append(row)
    return row
  }

  function refreshTiming() {
    const kind = select('timingKind').value
    find('[data-fixed]').hidden = kind !== 'fixed'
    find('[data-bounded]').hidden = kind !== 'bounded'
    input('slots').disabled = kind !== 'fixed'
    input('minSlots').disabled = input('maxSlots').disabled = kind !== 'bounded'
    const min = input('minSlots').valueAsNumber
    input('maxSlots').min = String(Number.isFinite(min) ? Math.max(1, min) : 1)
    let hint = `1 帧 = ${SLOT_MINUTES} 分钟`
    if (kind === 'fixed' && input('slots').value) hint += ` · 共 ${input('slots').valueAsNumber * SLOT_MINUTES} 分钟`
    if (kind === 'bounded' && input('minSlots').value && input('maxSlots').value) {
      hint += ` · 共 ${min * SLOT_MINUTES}–${input('maxSlots').valueAsNumber * SLOT_MINUTES} 分钟`
    }
    if (kind === 'dynamic' && base.timing.kind === 'dynamic') hint += ` · ${base.timing.description}`
    find('[data-time-hint]').textContent = hint
  }

  function refreshPose() {
    const verb = input('verb').value.trim()
    find('.pose-readout').textContent = verb ? `poseOf(「${verb}」) → ${poseOf(verb)}` : '输入动作词以匹配内置姿势'
  }

  function load(event: Definition, nextSource: Source) {
    const readonly = nextSource === 'builtin'
    base = event
    formVersion++
    source = nextSource
    const { scope, timing, visual } = event
    find('.editor-mode').textContent = readonly ? '内置 · 只读' : source === 'new' ? '未保存草稿' : '自定义 · 可编辑'
    copyButton.hidden = !readonly
    saveButton.disabled = readonly || busy
    deleteButton.hidden = nextSource !== 'custom'
    deleteButton.disabled = busy
    find('[data-add-parameter]').hidden = readonly
    for (const group of form.querySelectorAll('fieldset')) group.disabled = readonly
    for (const key of ['id', 'name', 'description', 'category'] as const) input(key).value = event[key]
    select('status').value = event.status ?? 'draft'
    select('scopeKind').value = scope.kind
    input('requireOtherAgent').checked = !!scope.requireOtherAgent
    loadLocales(scope)
    refreshProps(visual.propAnchor ?? '', scope.kind === 'locales' ? scope.props ?? [] : [], true)
    makeOptions(select('timingKind'), [['fixed', '固定帧数 · fixed'], ['bounded', '帧数区间 · bounded'],
      ...(timing.kind === 'dynamic' ? [['dynamic', '动态耗时 · dynamic'] as const] : [])])
    select('timingKind').value = timing.kind
    input('slots').value = String(timing.kind === 'fixed' ? timing.slots : 1)
    input('minSlots').value = String(timing.kind === 'bounded' ? timing.minSlots : 1)
    input('maxSlots').value = String(timing.kind === 'bounded' ? timing.maxSlots : 4)
    input('interruptible').checked = event.interruptible
    refreshTiming()
    params.replaceChildren()
    for (const [key, spec] of Object.entries(event.parameters ?? {})) addParameter(key, spec)
    for (const key of Object.keys(effectFields) as EffectKey[]) input(key).value = String(event.effects?.[key] ?? '')
    input('verb').value = visual.verb
    select('poseHint').value = visual.poseHint ?? ''
    suggestedVerb = visual.poseHint && poseVerbs[visual.poseHint] === visual.verb ? visual.verb : ''
    displayedBubble = typeof visual.bubbleTemplate === 'function'
      ? previewBubble(event, undefined, true) : visual.bubbleTemplate ?? ''
    input('bubbleTemplate').value = displayedBubble
    input('visualNotes').value = visual.visualNotes
    refreshPose()
    clearFieldErrors()
  }

  function current(): Definition {
    if (source === 'builtin') return base
    const val = (key: string) => input(key).value.trim()
    const global = select('scopeKind').value === 'global'
    const other = input('requireOtherAgent').checked
    let scope: EventScope
    if (global) scope = { kind: 'global' }
    else {
      scope = { kind: 'locales', locales: checkedValues('[data-locales]') }
      const props = checkedValues('[data-props]')
      if (props.length) scope.props = props
      if (base.scope.kind === 'locales') {
        if (base.scope.minParticipants !== undefined) scope.minParticipants = base.scope.minParticipants
        if (base.scope.maxParticipants !== undefined) scope.maxParticipants = base.scope.maxParticipants
      }
    }
    if (other) scope.requireOtherAgent = true
    const kind = select('timingKind').value
    let timing: EventTiming
    if (kind === 'bounded') timing = { kind, minSlots: input('minSlots').valueAsNumber, maxSlots: input('maxSlots').valueAsNumber }
    else if (kind === 'dynamic' && base.timing.kind === kind) timing = base.timing
    else timing = { kind: 'fixed', slots: input('slots').valueAsNumber }

    const result: Definition = {
      id: val('id'), name: val('name'), category: val('category') as EventCategory,
      description: val('description'), scope, timing, interruptible: input('interruptible').checked,
      visual: { verb: val('verb'), visualNotes: val('visualNotes') }, status: val('status') as Definition['status'],
    }
    const parameters = Object.create(null) as Record<string, EventParamSpec>
    for (const row of Array.from(params.children) as HTMLElement[]) {
      const key = row.querySelector<HTMLInputElement>('[data-key]')!.value.trim()
      if (!key) continue
      const type = row.querySelector<HTMLSelectElement>('select')!.value as EventParamSpec['type']
      const original = paramMetadata.get(row)!
      const spec: EventParamSpec = {
        ...(type === original.type ? original : {}), type,
        description: row.querySelector<HTMLInputElement>('[data-description]')!.value.trim(),
      }
      delete spec.required
      if (row.querySelector<HTMLInputElement>('[data-required]')!.checked) spec.required = true
      if (type === 'array') spec.itemsType ??= 'string'
      parameters[key] = spec
    }
    if (Object.keys(parameters).length) result.parameters = parameters
    const effects: EventEffects = {}
    if (base.effects?.relationDeltaRange) effects.relationDeltaRange = base.effects.relationDeltaRange
    for (const key of Object.keys(effectFields) as EffectKey[]) {
      if (val(key)) effects[key] = input(key).valueAsNumber
    }
    if (Object.keys(effects).length) result.effects = effects
    if (val('poseHint')) result.visual.poseHint = val('poseHint') as PoseKind
    if (val('propAnchor')) result.visual.propAnchor = val('propAnchor')
    const bubble = val('bubbleTemplate')
    if (typeof base.visual.bubbleTemplate === 'function' && source === 'custom') {
      // A template edited in code remains callable until the user explicitly replaces its text.
      result.visual.bubbleTemplate = bubble === displayedBubble ? base.visual.bubbleTemplate : bubble
    } else if (bubble) result.visual.bubbleTemplate = bubble
    if (source === 'custom') {
      if (base.handlers) result.handlers = base.handlers
      if (base.isAvailable) result.isAvailable = base.isAvailable
      if (base.validateArgs) result.validateArgs = base.validateArgs
    }
    return result
  }

  function clearFieldErrors() {
    for (const control of form.querySelectorAll<HTMLInputElement>('input, textarea, select')) {
      control.setCustomValidity('')
    }
  }

  function validate(event: Definition) {
    clearFieldErrors()
    if (event.scope.kind === 'locales' && !event.scope.locales.length) select('scopeKind').setCustomValidity('请至少选择一个触发地点。')
    const keys = new Set<string>()
    if (event.timing.kind === 'bounded') keys.add('slots')
    for (const key of params.querySelectorAll<HTMLInputElement>('[data-key]')) {
      const name = key.value.trim()
      if (!name) key.setCustomValidity('请填写参数名。')
      if (['constructor', '__proto__', 'prototype'].includes(name)) key.setCustomValidity('请更换参数名。')
      if (keys.has(name)) key.setCustomValidity('参数名已使用，区间事件的 slots 由注册中心管理。')
      keys.add(name)
    }
    for (const control of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[required]')) {
      if (!control.value.trim() && !control.disabled) control.setCustomValidity('请填写此项。')
    }
    if (hooks.hasEvent(event.id) && (source !== 'custom' || event.id !== base.id)) {
      input('id').setCustomValidity('该事件 ID 已存在，请使用新 ID。')
    }
    const invalid = Array.from(form.querySelectorAll<HTMLInputElement>('input, select, textarea'))
      .find(control => !control.validity.valid && control.willValidate)
    if (invalid) {
      const group = invalid.closest('details')
      if (group) group.open = true
      invalid.reportValidity()
      return false
    }
    return true
  }

  function startDraft(event: Definition) {
    load(event, 'new')
    hooks.onDraft()
    input('id').closest('details')!.open = true
    input('id').focus()
    input('id').select()
  }

  function duplicate() {
    let id = base.id + '_copy'
    for (let suffix = 2; hooks.hasEvent(id); suffix++) id = base.id + '_copy_' + suffix
    const wasDynamic = base.timing.kind === 'dynamic'
    const clone: Definition = {
      ...base, id, name: base.name + '（副本）', status: 'draft',
      timing: wasDynamic ? { kind: 'fixed', slots: 1 } : base.timing,
      visual: { ...base.visual, bubbleTemplate: input('bubbleTemplate').value || undefined },
    }
    delete clone.handlers
    delete clone.isAvailable
    delete clone.validateArgs
    startDraft(clone)
    hooks.notify(wasDynamic ? '已复制。请为副本设置固定帧数或帧数区间。' : '已复制为可编辑的草稿。')
  }

  function showDialog(title: string) {
    const body = find('[data-dialog-body]')
    body.replaceChildren()
    find('#dialog-title').textContent = title
    if (!dialog.open) dialog.showModal()
    return body
  }

  function showCode() {
    const event = current()
    const body = showDialog('Schema / 事件代码')
    for (const [title, code] of [
      ['OpenAI Function Calling', JSON.stringify(toolRegistry.toOpenAITool(event), null, 2)],
      ['TypeScript · defineEvent', formatEventSource(event)],
    ]) {
      const heading = document.createElement('h3')
      heading.textContent = title
      const block = document.createElement('pre')
      block.tabIndex = 0
      block.textContent = code
      body.append(heading, block)
    }
  }

  async function copyPrompt() {
    const event = current()
    const path = source === 'builtin' ? hooks.definitionPath(event) : customPath
    const prompt = `请为镜湖校园事件「${event.name}」补全执行逻辑与画面表现。\n\n事件 ID：${event.id}\n定义文件：${path}\n\n画面需求\n${event.visual.visualNotes}\n\n事件定义\n\`\`\`ts\n${formatEventSource(event)}\n\`\`\`\n\n请根据 scope、timing、parameters 与 effects 实现所需生命周期 handlers，按 visualNotes 对齐角色动画、道具锚点和头顶气泡，并在事件工坊预览后验证。\n`
    try {
      await navigator.clipboard.writeText(prompt)
      hooks.notify('AI 开发指令已复制。')
    } catch {
      const body = showDialog('复制 AI 开发指令')
      const area = document.createElement('textarea')
      area.setAttribute('aria-label', 'AI 开发指令')
      area.readOnly = true
      area.rows = 15
      area.value = prompt
      body.append(area)
      area.focus()
      area.select()
      hooks.notify('请使用系统复制快捷键复制已选中的指令。')
    }
  }

  async function request(url: string, options: RequestInit) {
    const response = await fetch(url, options)
    const result = await response.json().catch(() => null) as { ok: boolean; error?: string } | null
    if (!response.ok || !result?.ok) throw new Error(result?.error || `请求失败（HTTP ${response.status}）`)
  }

  async function writeEvent(method: 'save' | 'delete') {
    if (busy || source === 'builtin') return
    const event = current()
    if (method === 'save' && !validate(event)) return
    const previousId = source === 'custom' ? base.id : undefined
    if (method === 'delete' && !previousId) return
    const submittedVersion = formVersion
    busy = true
    for (const group of form.querySelectorAll('fieldset')) group.disabled = true
    saveButton.disabled = deleteButton.disabled = true
    try {
      if (method === 'save') {
        await request('/__dev/events/save', {
          method: 'POST', body: JSON.stringify({ ...event, handlers: undefined, isAvailable: undefined, validateArgs: undefined }),
          headers: { 'Content-Type': 'application/json', ...(previousId ? { 'X-Event-Original-Id': previousId } : { 'If-None-Match': '*' }) },
        })
        const stillEditing = submittedVersion === formVersion
        if (stillEditing) load(event, 'custom')
        hooks.onSaved(event, previousId, stillEditing)
        hooks.notify('已保存到 src/events/catalog/custom.ts')
      } else {
        await request('/__dev/events/' + encodeURIComponent(previousId!), { method: 'DELETE' })
        const stillEditing = submittedVersion === formVersion
        if (stillEditing) load(freshDraft(), 'new')
        hooks.onDeleted(previousId!, stillEditing)
        hooks.notify('自定义事件已删除。')
      }
    } catch (error) {
      hooks.notify(errMessage(error), true)
    } finally {
      busy = false
      saveButton.disabled = !copyButton.hidden
      for (const group of form.querySelectorAll('fieldset')) group.disabled = !copyButton.hidden
      deleteButton.disabled = false
    }
  }

  function confirmDelete() {
    if (source !== 'custom' || busy) return
    const body = showDialog('删除自定义事件')
    const message = document.createElement('p')
    message.textContent = `从 ${customPath} 中删除「${base.name}」（${base.id}）？`
    const cancel = document.createElement('button')
    cancel.type = 'button'
    cancel.textContent = '取消'
    cancel.onclick = () => dialog.close()
    const confirm = document.createElement('button')
    confirm.type = 'button'
    confirm.className = 'danger'
    confirm.textContent = '确认删除'
    confirm.onclick = () => { dialog.close(); void writeEvent('delete') }
    body.append(message, cancel, confirm)
    cancel.focus()
  }

  // Closed sections must expand before a browser can focus and report their invalid inputs.
  form.noValidate = true
  form.addEventListener('submit', e => { e.preventDefault(); void writeEvent('save') })
  form.addEventListener('input', e => {
    const control = e.target as HTMLInputElement
    control.setCustomValidity('')
    if (control.name === 'verb') refreshPose()
    if (['slots', 'minSlots', 'maxSlots'].includes(control.name)) refreshTiming()
  })
  form.addEventListener('change', e => {
    const control = e.target as HTMLInputElement
    if (control.name === 'scopeKind' || control.closest('[data-locales]')) {
      refreshProps(select('propAnchor').value, checkedValues('[data-props]'))
    }
    if (control.name === 'timingKind') refreshTiming()
    if (control.name === 'poseHint') {
      const verb = input('verb')
      const suggestion = poseVerbs[select('poseHint').value as PoseKind]
      if (suggestion && poseOf(suggestion) === select('poseHint').value && (!verb.value.trim() || verb.value === suggestedVerb)) {
        verb.value = suggestion
        suggestedVerb = suggestion
      }
      refreshPose()
    }
  })
  copyButton.onclick = duplicate
  find('[data-add-parameter]').onclick = () => addParameter().querySelector<HTMLInputElement>('input')!.focus()
  params.onclick = e => (e.target as Element).closest('[data-remove]')?.closest('.parameter-row')?.remove()
  find('[data-action="preview"]').onclick = () => hooks.onPreview(current())
  find('[data-action="ai"]').onclick = () => void copyPrompt()
  find('[data-action="code"]').onclick = showCode
  deleteButton.onclick = confirmDelete
  find('[data-close]').onclick = () => dialog.close()
  dialog.onclick = e => { if (e.target === dialog) dialog.close() }

  return { current, load: (event: Definition, mode: 'builtin' | 'custom') => load(event, mode), newDraft: () => startDraft(freshDraft()) }
}
