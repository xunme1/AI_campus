import { KERNEL_VERSION, SLOT_MINUTES, TICKS_PER_DAY, type PauseRequest, type PauseTarget, type WorldMeta } from '../shared/simContracts'
import type { WebSocketCampusBridge } from '../wsCampusBridge'
import { weekday } from '../shared/activities'
import { element, errorText, tickTime } from './controls'

const perHour = 60 / SLOT_MINUTES
const campusTime = (day: number, tick: number) => `第 ${day} 天 · ${weekday(day)} ${tickTime(tick)}`
function targetTime(target: PauseTarget) {
  if (target.kind === 'campus') return campusTime(target.day, target.tickInDay)
  return '现实 ' + new Date(target.deadlineMs).toLocaleString('zh-CN',
    { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function pauseControls(signal: AbortSignal) {
  const options = { signal }
  const dialog = element<HTMLDialogElement>('pause-dialog')
  const form = element<HTMLFormElement>('pause-form')
  const button = (id: string) => element<HTMLButtonElement>('pause-' + id)
  const open = element<HTMLButtonElement>('auto-pause')
  const mode = element<HTMLSelectElement>('pause-mode')
  const day = element<HTMLInputElement>('pause-day')
  const hour = element<HTMLSelectElement>('pause-hour')
  const minute = element<HTMLSelectElement>('pause-minute')
  const clock = element<HTMLInputElement>('pause-clock')
  const when = element('pause-when'), hint = element('pause-hint'), error = element('pause-error')
  const clear = button('clear'), save = button('save'), confirm = button('confirm')
  for (const [field, count, scale] of [[hour, 24, 1], [minute, perHour, SLOT_MINUTES]] as const) {
    for (let i = 0; i < count; i++) field.add(new Option(String(i * scale).padStart(2, '0'), String(i)))
  }
  let live: WebSocketCampusBridge | undefined
  let meta: WorldMeta | undefined
  let world: string | undefined
  let busy = false

  function read(): PauseRequest | undefined {
    if (!meta || !form.checkValidity()) return
    if (mode.value === 'clock') return { kind: 'clock', minutes: clock.valueAsNumber }
    const tickInDay = Number(hour.value) * perHour + Number(minute.value)
    const days = day.valueAsNumber
    if (mode.value === 'campus') {
      if (days < meta.day || days === meta.day && tickInDay <= meta.tickInDay) return
      return { kind: 'campus', day: days, tickInDay }
    }
    const ticks = days * TICKS_PER_DAY + tickInDay
    if (Number.isSafeInteger(ticks) && ticks > 0) return { kind: 'duration', ticks }
  }

  function render() {
    if (!meta || !dialog.open) return
    const wall = mode.value === 'clock', absolute = mode.value === 'campus'
    const stale = meta.recording?.id !== world
    element('pause-now').textContent = '当前 ' + campusTime(meta.day, meta.tickInDay)
    element('pause-clock-fields').hidden = !wall
    element('pause-campus-fields').hidden = wall
    day.disabled = hour.disabled = minute.disabled = wall
    clock.disabled = !wall
    day.min = absolute ? String(meta.day) : '0'
    element('pause-day-label').textContent = absolute ? '第几天' : '天数'
    const request = read()
    const start = meta.tickInDay + (request?.kind === 'duration' ? request.ticks : 0)
    const target = request?.kind === 'campus' ? targetTime(request)
      : campusTime(meta.day + Math.floor(start / TICKS_PER_DAY), start % TICKS_PER_DAY)
    when.textContent = stale ? '校园已重置，请重新打开此窗口。'
      : !request ? (wall ? '请填写正整数分钟。' : absolute ? '请选择晚于当前的校园时刻。' : '请设置至少 10 分钟的校园时长。')
      : request.kind === 'clock' ? `确认后 ${request.minutes} 分钟自动暂停` : target + ' 暂停'
    hint.textContent = wall ? '模型等待和手动暂停都计时。到点时若正在处理一帧，完成该帧后暂停。'
      : '每帧 10 分钟。切换倍速不会改变目标，关闭页面后内核仍按计划运行。'
    clear.hidden = !meta.autoPause
    clear.disabled = busy || stale
    save.hidden = meta.running || wall
    confirm.disabled = save.disabled = busy || !request || stale
    confirm.textContent = busy ? '正在设置…' : meta.running ? '保存设置' : '设置并播放'
  }

  function fill(target?: PauseTarget) {
    day.value = String(target?.kind === 'campus' ? target.day : mode.value === 'campus' ? (meta?.day ?? 1) + 1 : 1)
    const time = target?.kind === 'campus' ? target.tickInDay : 0
    hour.value = String(Math.floor(time / perHour))
    minute.value = String(time % perHour)
    clock.value = String(target?.kind === 'clock' ? Math.max(1, Math.ceil((target.deadlineMs - Date.now()) / 60_000)) : 30)
    error.hidden = true
    render()
  }

  async function submit(target: PauseRequest | undefined, play: boolean) {
    const remote = live
    if (!remote || !target || busy || world !== meta?.recording?.id) return
    busy = true
    error.hidden = true
    render()
    try {
      await remote.request('/api/world/auto-pause', 'PUT', { target, play, expectedRecordingId: world }, signal)
      if (remote === live) dialog.close()
    } catch (e) {
      if (remote === live) {
        error.textContent = errorText(e)
        error.hidden = false
      }
    } finally {
      busy = false
      render()
    }
  }

  open.addEventListener('click', () => {
    if (!live || !meta) return
    world = meta.recording?.id
    mode.value = meta.autoPause?.kind ?? 'duration'
    dialog.showModal()
    fill(meta.autoPause)
  }, options)
  button('close').addEventListener('click', () => dialog.close(), options)
  mode.addEventListener('change', () => fill(), options)
  form.addEventListener('input', () => { error.hidden = true; render() }, options)
  clear.addEventListener('click', () => void submit({ kind: 'clear' }, false), options)
  save.addEventListener('click', () => void submit(read(), false), options)
  form.addEventListener('submit', event => {
    event.preventDefault()
    void submit(read(), !meta?.running)
  }, options)

  return (bridge: WebSocketCampusBridge | undefined, next: WorldMeta | undefined) => {
    live = bridge
    meta = next
    open.hidden = !bridge || !next || next.kernelVersion !== KERNEL_VERSION || !next.recording?.temporary
    if (open.hidden || !next) {
      if (dialog.open) dialog.close()
      return
    }
    open.classList.toggle('scheduled', !!next.autoPause)
    open.classList.toggle('reached', !!next.pausedAtTarget)
    element('pause-target').textContent = next.autoPause ? targetTime(next.autoPause)
      : next.pausedAtTarget ? '已到达目标，已暂停' : '未设置'
    render()
  }
}
