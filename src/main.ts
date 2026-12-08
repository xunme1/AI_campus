import {
  createTownMap, studentPortrait, type MapDocument, type ResidentEntry,
} from './renderer'
import type { CampusWeather } from './shared/protocol'
import { LocalCampusBridge, type CampusBridge, type CampusWorldFrame, type StudentFrame } from './campusBridge'
import type { CampusTopology } from './campusRoutes'
import './sandbox.css'

if (import.meta.env.DEV) {
  const studioLink = document.createElement('a')
  studioLink.href = '/event-studio.html'
  studioLink.textContent = '事件工坊 · DEV'
  studioLink.style.cssText = [
    'pointer-events:auto', 'white-space:nowrap', 'text-decoration:none', 'font-size:11px',
    'font-weight:650', 'color:#305541', 'background:#e7eddc', 'border:1px solid #c4d2b8',
    'border-radius:99px', 'padding:6px 10px',
  ].join(';')
  document.querySelector('.campus-title')?.append(studioLink)
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error('缺少界面元素 ' + id)
  return found as T
}

async function loadJson<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(url + ' (' + response.status + ')')
  return response.json() as Promise<T>
}

const timeText = (minutes: number) =>
  [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':')

function asResident(student: StudentFrame): ResidentEntry {
  return { locale: student.locale, member: {
    id: student.id, name: student.name, appearance: { look: student.look },
    at: student.position, verb: student.status, route: student.route,
    thought: student.thought && {
      sim_minutes: student.thought.sequence, text: student.thought.text, line: student.thought.text,
    },
  } }
}

function connectViewer(
  map: ReturnType<typeof createTownMap>,
  bridge: CampusBridge,
  topology: CampusTopology,
) {
  const studentList = element('students')
  const guide = element('guide')
  const toggle = element<HTMLButtonElement>('guide-toggle')
  const guideBody = element('guide-body')
  const destination = element<HTMLSelectElement>('destination')
  const time = element<HTMLInputElement>('time')
  const move = element<HTMLButtonElement>('move')
  const speak = element<HTMLButtonElement>('speak')
  const notice = element('notice')
  const compact = window.matchMedia('(max-width: 720px)')
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  const locales = new Map(topology.locales.map(locale => [locale.id, locale.name]))
  const weatherButtons = document.querySelectorAll<HTMLButtonElement>('[data-weather]')
  let selected = ''
  let frame: CampusWorldFrame | undefined
  let profileKey = ''
  let followed: string | null = null
  let lastDetails = ''

  for (const locale of topology.locales) destination.add(new Option(locale.name, locale.id))
  destination.value = 'outdoor_plaza_01'

  function applyInsets() {
    const rect = guide.getBoundingClientRect()
    const expanded = !guideBody.hidden
    map.setViewInsets({
      left: 12, top: compact.matches ? 56 : 12,
      right: !compact.matches && expanded ? window.innerWidth - rect.left + 12 : 12,
      bottom: compact.matches && expanded ? window.innerHeight - rect.top + 10 : 55,
    })
  }

  function setExpanded(on: boolean) {
    guideBody.hidden = !on
    toggle.setAttribute('aria-expanded', String(on))
    toggle.title = on ? '收起校园手册' : '展开校园手册'
    guide.classList.toggle('collapsed', !on)
    applyInsets()
  }

  function follow(id: string) {
    followed = id
    map.setSelected(id)
    map.watch(id, () => { followed = null })
  }

  function select(id: string) {
    if (!frame?.students.some(student => student.id === id)) return
    selected = id
    follow(id)
    showDetails()
  }

  function showDetails() {
    const student = frame?.students.find(member => member.id === selected)
    const key = JSON.stringify([selected, student?.locale, student?.status, student?.destination, destination.value])
    if (key === lastDetails) return
    lastDetails = key
    for (const button of studentList.querySelectorAll<HTMLButtonElement>('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.student === selected))
    }
    element('selected-name').textContent = student?.name ?? '学生动态'
    element('student-status').textContent = student?.status ?? ''
    let place = student ? (locales.get(student.locale) ?? '校园步道') : '暂无在校学生'
    if (student?.destination) place += ' → ' + locales.get(student.destination)
    element('current-locale').textContent = place
    move.disabled = !student || (student.destination ?? student.locale) === destination.value
    speak.disabled = !student
  }

  function showProfiles(students: readonly StudentFrame[]) {
    const key = JSON.stringify(students.map(s => [s.id, s.name, s.major, s.gender, s.look]))
    if (key === profileKey) return
    profileKey = key
    const buttons = students.map(student => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'student'
      button.dataset.student = student.id
      button.title = [student.name, student.gender, student.major, locales.get(student.dorm)].join(' · ')
      const icon = document.createElement('span')
      icon.className = 'portrait'
      icon.style.setProperty('--shirt', student.look.top)
      const image = document.createElement('img')
      image.alt = ''
      image.src = studentPortrait(student.look)
      icon.append(image)
      const label = document.createElement('span')
      label.className = 'profile-label'
      const name = document.createElement('strong')
      name.textContent = student.name
      const major = document.createElement('small')
      major.textContent = student.major
      label.append(name, major)
      button.append(icon, label)
      return button
    })
    studentList.replaceChildren(...buttons)
    element('student-count').textContent = students.length + ' 人'
    if (!students.some(s => s.id === selected)) {
      selected = students[0]?.id ?? ''
      map.setSelected(selected || null)
    }
    lastDetails = ''
  }

  const unsubscribe = bridge.subscribe(next => {
    if (frame && next.tick <= frame.tick) return
    if (frame?.minutes !== next.minutes || frame.weather !== next.weather) {
      map.setScenery(next.minutes, next.weather)
      const clock = timeText(next.minutes)
      element<HTMLOutputElement>('clock').value = clock
      time.value = String(next.minutes)
      time.setAttribute('aria-valuetext', clock)
      time.style.setProperty('--progress', (next.minutes / 14.4) + '%')
      for (const button of weatherButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.weather === next.weather))
      }
    }
    frame = next
    map.update(next.students.map(asResident))
    showProfiles(next.students)
    showDetails()
  })
  toggle.addEventListener('click', () => setExpanded(guideBody.hidden), options)
  compact.addEventListener('change', () => setExpanded(!compact.matches), options)
  setExpanded(!compact.matches)
  const resize = new ResizeObserver(applyInsets)
  resize.observe(guide)
  window.addEventListener('resize', applyInsets, options)
  studentList.addEventListener('click', event => {
    const id = (event.target as Element).closest<HTMLButtonElement>('[data-student]')?.dataset.student
    if (id) select(id)
  }, options)
  map.onVillagerClick = select
  time.addEventListener('input', () => bridge.dispatch({ type: 'time', minutes: time.valueAsNumber }), options)
  for (const button of weatherButtons) {
    button.addEventListener('click', () =>
      bridge.dispatch({ type: 'weather', weather: button.dataset.weather as CampusWeather }), options)
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-camera]')) {
    button.addEventListener('click', () => {
      followed = null
      map.watch(null)
      map.cameraPreset(button.dataset.camera as 'street' | 'overhead' | 'center')
    }, options)
  }
  destination.addEventListener('change', showDetails, options)
  move.addEventListener('click', () => {
    if (!selected) return
    if (followed !== selected) follow(selected)
    bridge.dispatch({ type: 'move', student: selected, destination: destination.value })
    notice.textContent = '已前往' + locales.get(destination.value)
  }, options)
  speak.addEventListener('click', () => {
    if (!selected) return
    if (followed !== selected) follow(selected)
    bridge.dispatch({ type: 'speak', student: selected })
  }, options)

  map.cameraPreset(compact.matches ? 'street' : 'center')
  return () => {
    listeners.abort()
    resize.disconnect()
    unsubscribe()
    bridge.dispose()
    map.dispose()
  }
}

async function start() {
  const [doc, topology] = await Promise.all([
    loadJson<MapDocument>('/campus_map.json'), loadJson<CampusTopology>('/campus_topology.json'),
  ])
  if (doc.id !== topology.map_id || doc.content_hash !== topology.map_hash) {
    throw new Error('地图与步行路线版本不匹配，请重新生成校园地图。')
  }
  const map = createTownMap(doc, element('map'))
  try {
    await map.ready
    const stop = connectViewer(map, new LocalCampusBridge(topology), topology)
    window.addEventListener('pagehide', event => { if (!event.persisted) stop() })
    import.meta.hot?.dispose(stop)
  } catch (error) {
    map.dispose()
    throw error
  }
  element('loading').hidden = true
}

void start().catch((error: unknown) => {
  const loading = element('loading')
  const message = document.createElement('span')
  message.textContent = '校园载入失败。' + (error instanceof Error ? error.message : String(error))
  const retry = document.createElement('button')
  retry.textContent = '重新载入'
  retry.onclick = () => location.reload()
  loading.replaceChildren(message, retry)
  console.error(error)
})
