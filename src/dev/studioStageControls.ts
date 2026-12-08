import type { StudentFrame } from '../campusBridge'
import { studentPortrait } from '../renderer'
import { studioIcon, type StudioIcon } from './studioIcons'

type Choice = readonly [value: string, label: string, icon?: StudioIcon]
const times: Choice[] = [['480', '08:00 晨'], ['750', '12:30 午'], ['1050', '17:30 暮'], ['1290', '21:30 夜']]
const weather: Choice[] = [['clear', '晴', 'sun'], ['cloudy', '多云', 'cloud'], ['rain', '雨', 'rain'], ['snow', '雪', 'snow']]
const camera: Choice[] = [['street', '街景', 'street'], ['overhead', '俯视', 'layers'], ['focus', '聚焦角色', 'focus']]
const modes: Choice[] = [['instant', '瞬移就位', 'bolt'], ['walk', '步行前往', 'walk']]

function choices(group: string, label: string, options: Choice[], selected: string) {
  const buttons = options.map(([value, text, icon]) =>
    `<button type="button" data-value="${value}" aria-pressed="${value === selected}">${icon ? studioIcon(icon, 14) : ''}${text}</button>`).join('')
  return `<div class="stage-group" data-group="${group}" role="group" aria-label="${label}">
    <span class="stage-label">${label}</span><div class="stage-options">${buttons}</div></div>`
}

export function stageControls(host: HTMLElement, students: StudentFrame[], signal: AbortSignal) {
  host.innerHTML = `
    <div class="stage-map"></div>
    <section class="stage-controls" aria-label="实时预览设置">
      <div class="stage-heading">${studioIcon('live', 19)}<h2>实时预览</h2>
        <button type="button" class="stage-fold" aria-controls="stage-cast stage-environment">${studioIcon('chevron', 14)}</button>
      </div>
      <div class="stage-cast" id="stage-cast">
        <label class="stage-group" data-group="student"><span class="stage-label">测试学生</span>
          <span class="stage-student"><img alt=""><select aria-label="测试学生"></select></span></label>
        ${choices('mode', '触发方式', modes, 'instant')}
      </div>
      <div class="stage-environment" id="stage-environment">
        ${choices('time', '时间', times, '750')}${choices('weather', '天气', weather, 'clear')}${choices('camera', '镜头', camera, 'focus')}
      </div>
    </section>
    <div class="stage-status" role="status">
      <span class="stage-status-dot" aria-hidden="true"></span><strong class="stage-state">待预览</strong>
      <span class="stage-meta"><b data-info="actor"></b><span data-info="locale"></span><code data-info="pose"></code><span data-info="anchor"></span></span>
    </div>
    <details class="stage-help"><summary title="地图操作" aria-label="地图操作">${studioIcon('mouse', 17)}</summary>
      <div><strong>地图操作</strong><p>拖动平移 · 滚轮缩放<br>右键拖动环绕 · 悬停查看室内</p></div>
    </details>
    <div class="stage-loading" role="status">正在载入镜湖校园…</div>`
  const controls = host.querySelector<HTMLElement>('.stage-controls')!
  const fold = controls.querySelector<HTMLButtonElement>('.stage-fold')!
  const compact = matchMedia('(max-width: 720px)')
  function foldControls(closed: boolean) {
    controls.classList.toggle('is-collapsed', closed)
    fold.setAttribute('aria-expanded', String(!closed))
    fold.setAttribute('aria-label', closed ? '展开预览设置' : '收起预览设置')
    fold.title = fold.getAttribute('aria-label')!
    for (const group of controls.querySelectorAll<HTMLElement>('.stage-cast, .stage-environment')) group.hidden = closed
  }
  foldControls(compact.matches)
  fold.addEventListener('click', () => foldControls(fold.getAttribute('aria-expanded') === 'true'), { signal })
  compact.addEventListener('change', () => foldControls(compact.matches), { signal })

  const select = controls.querySelector('select')!
  const portrait = controls.querySelector('img')!
  students.forEach(student => select.add(new Option(student.name, student.id)))
  function selectStudent(profile: StudentFrame) {
    select.value = profile.id
    portrait.src = studentPortrait(profile.look)
  }

  const status = host.querySelector<HTMLElement>('.stage-status')!
  const stateLabel = status.querySelector<HTMLElement>('.stage-state')!
  const actor = status.querySelector<HTMLElement>('[data-info="actor"]')!
  const locale = status.querySelector<HTMLElement>('[data-info="locale"]')!
  const pose = status.querySelector<HTMLElement>('[data-info="pose"]')!
  const prop = status.querySelector<HTMLElement>('[data-info="anchor"]')!
  function showStatus(state: string, name: string, place: string, poseName = '', propName = '', propId = '') {
    for (const [el, value] of [[stateLabel, state], [actor, name], [locale, place], [pose, poseName], [prop, propName]] as const) {
      if (el.textContent !== value) el.textContent = value
      el.hidden = !value
    }
    status.dataset.state = state === '步行中' ? 'walking' : 'ready'
    prop.title = propId
  }
  function press(group: string, value: string) {
    for (const button of controls.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] button`)) {
      button.setAttribute('aria-pressed', String(button.dataset.value === value))
    }
  }
  selectStudent(students[0])
  return { controls, select, selectStudent, showStatus, press, status,
    mapHost: host.querySelector<HTMLElement>('.stage-map')!,
    loading: host.querySelector<HTMLElement>('.stage-loading')! }
}
