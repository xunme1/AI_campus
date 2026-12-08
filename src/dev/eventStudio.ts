import { basicEvents, campusEvents, socialEvents, campusEventRegistry, customEvents, type EventDefinition, type EventCategory } from '../events/index'
import type { CampusLocale, CampusTopology } from '../campusRoutes'
import type { MapDocument } from '../shared/mapDocument'
import { createEventStudioEditor } from './eventStudioEditor'
import { createStudioStage } from './eventStudioStage'
import { studioIcon, type StudioIcon } from './studioIcons'
import './eventStudio.css'

type StudioEvent = EventDefinition<any>
type Filter = EventCategory | 'all' | 'draft'
const filters: [Filter, string][] = [
  ['all', '全部'], ['basic', '基础'], ['solo', '单人'], ['social', '社交'], ['group', '多人'], ['draft', '草稿'],
]
const categoryIcons: Record<EventCategory, StudioIcon> = {
  basic: 'leaf', solo: 'user', social: 'chat', group: 'group', world: 'layers',
}
const verbIcons: Record<string, StudioIcon> = {
  歇脚: 'leaf', 前往: 'walk', 阅读: 'book', 睡觉: 'moon', 喝咖啡: 'coffee', 吃饭: 'meal', 张贴海报: 'note',
}
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
let toastTimeout = 0

function notify(message: string, error = false) {
  const toast = byId('studio-toast')
  toast.classList.toggle('error', error)
  toast.textContent = message
  toast.hidden = false
  window.clearTimeout(toastTimeout)
  toastTimeout = window.setTimeout(() => { toast.hidden = true }, error ? 6200 : 3200)
}

function timingLabel({ timing }: StudioEvent) {
  if (timing.kind === 'fixed') return `固定 ${timing.slots} 帧`
  if (timing.kind === 'bounded') return `${timing.minSlots}–${timing.maxSlots} 帧`
  return '动态'
}

function scopeLabel({ scope }: StudioEvent, locales: readonly CampusLocale[]) {
  if (scope.kind === 'global') return '全校园'
  return scope.locales.map(id => {
    if (id === 'home_*') return '全部宿舍'
    if (id === 'outdoor_*') return '全部室外'
    return locales.find(locale => locale.id === id)?.name ?? id
  }).join('、')
}

function span(className: string, text?: string) {
  const node = document.createElement('span')
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function eventRow(event: StudioEvent, custom: boolean, selected: boolean, locales: readonly CampusLocale[]) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'event-row'
  button.dataset.id = event.id
  button.dataset.category = event.category
  button.setAttribute('aria-pressed', String(selected))
  const icon = span('event-icon')
  icon.innerHTML = studioIcon(verbIcons[event.visual.verb] ?? categoryIcons[event.category], 20)
  const info = span('event-info')
  const top = span('event-top')
  const name = span('event-name', event.name)
  const origin = span('event-origin', custom ? '自定义' : '内置')
  const state = event.status ?? 'ready'
  const status = span('event-status', state)
  status.dataset.state = state
  top.append(name, origin, status)

  const details = span('event-details')
  const timing = span('event-timing')
  timing.innerHTML = studioIcon('clock', 11)
  timing.append(timingLabel(event))
  const scope = span('event-scope')
  scope.innerHTML = studioIcon('pin', 11)
  const summary = scopeLabel(event, locales)
  scope.append(span('scope-text', summary))
  scope.title = summary
  details.append(timing, scope)
  info.append(top, details)
  button.append(icon, info)
  return button
}

async function readCampusFile<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`读取 ${url} 失败（${response.status}）`)
  return response.json()
}

async function openStudio() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    el.innerHTML = studioIcon(el.dataset.icon as StudioIcon, el.classList.contains('brand-mark') ? 27 : 17)
  }
  const [topology, campusMap] = await Promise.all([
    readCampusFile<CampusTopology>('/campus_topology.json'), readCampusFile<MapDocument>('/campus_map.json'),
  ])
  const stageHost = byId('studio-stage')
  stageHost.replaceChildren()
  const stage = createStudioStage(stageHost, campusMap, topology)
  let catalog = campusEventRegistry.listAll()
  let customIds = new Set(customEvents.map(event => event.id))
  let selected = ''
  let filter: Filter = 'all'
  const chips = byId('catalog-filters')
  const list = byId('catalog-list')
  const editorHost = byId('event-editor')
  const newButton = byId<HTMLButtonElement>('new-event')
  const editor = createEventStudioEditor(editorHost, topology.locales, {
    notify,
    hasEvent: id => catalog.some(event => event.id === id),
    definitionPath(event) {
      const catalogs = { basic: basicEvents, campus: campusEvents, social: socialEvents }
      const module = Object.entries(catalogs).find(([, events]) => events.some(entry => entry.id === event.id))
      return `src/events/catalog/${module?.[0] ?? 'custom'}.ts`
    },
    onPreview: event => stage.preview(event),
    onDraft() {
      selected = ''
      renderList()
    },
    onSaved(event, previousId, stillEditing) {
      // Vite may publish the new catalog before the corresponding HTTP response arrives.
      const index = catalog.findIndex(item => item.id === (previousId ?? event.id) || item.id === event.id)
      if (index < 0) catalog.push(event)
      else catalog[index] = event
      if (previousId) customIds.delete(previousId)
      customIds.add(event.id)
      if (stillEditing) {
        selected = event.id
        if (!matchesFilter(event)) filter = 'all'
      }
      renderList()
      if (stillEditing) stage.preview(event)
    },
    onDeleted(id, stillEditing) {
      catalog = catalog.filter(item => item.id !== id)
      customIds.delete(id)
      if (stillEditing) choose(catalog.find(matchesFilter) ?? catalog[0])
      else renderList()
    },
  })

  function matchesFilter(event: StudioEvent) {
    return filter === 'all' || (filter === 'draft' ? event.status === 'draft' : event.category === filter)
  }

  function renderList() {
    const rows = catalog.filter(matchesFilter)
    byId('catalog-count').textContent = `${rows.length} 项`
    if (catalog.some(event => event.category === 'world') && !chips.querySelector('[data-filter="world"]')) {
      addFilter('world', '世界')
    }
    for (const chip of chips.querySelectorAll<HTMLButtonElement>('button')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.filter === filter))
    }
    list.replaceChildren(...rows.map(event => eventRow(event, customIds.has(event.id), event.id === selected, topology.locales)))
    if (!rows.length) list.append(span('catalog-empty', '此分类尚未注册事件。'))
  }

  function choose(event: StudioEvent) {
    selected = event.id
    editor.load(event, customIds.has(event.id) ? 'custom' : 'builtin')
    renderList()
    stage.preview(event)
  }

  function addFilter(value: Filter, title: string) {
    const chip = document.createElement('button')
    chip.type = 'button'
    chip.dataset.filter = value
    chip.textContent = title
    if (value === 'draft') chip.append(span('draft-word', 'draft'))
    chip.onclick = () => {
      filter = value
      renderList()
      list.scrollTop = 0
    }
    chips.append(chip)
  }

  for (const [value, title] of filters) addFilter(value, title)
  list.onclick = e => {
    const row = (e.target as Element).closest<HTMLButtonElement>('button[data-id]')
    const event = row && catalog.find(item => item.id === row.dataset.id)
    if (event) {
      const hadFocus = list.contains(document.activeElement)
      choose(event)
      if (hadFocus) list.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    }
  }
  newButton.disabled = false
  newButton.onclick = () => editor.newDraft()
  choose(catalog[0])

  // Source writes refresh the catalog in place, keeping the WebGL scene and open form alive.
  if (import.meta.hot) {
    import.meta.hot.accept('../events/index', next => {
      if (!next) return
      catalog = next.campusEventRegistry.listAll()
      customIds = new Set(next.customEvents.map((event: StudioEvent) => event.id))
      renderList()
    })
  }
  const dispose = () => stage.dispose()
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose() }, { once: true })
  import.meta.hot?.dispose(dispose)
  await stage.ready
}

if (import.meta.env.DEV) {
  openStudio().catch(error => {
    const message = error instanceof Error ? error.message : String(error)
    const status = document.querySelector<HTMLElement>('.stage-loading, .boot-message')
    if (status) status.textContent = `校园预览加载失败：${message}`
    notify(message, true)
  })
}
