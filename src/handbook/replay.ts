import { inflateRecording } from '../shared/recordingCodec'
import type { CampusRecording, RecordingMarker, RecordingSummary, StoredCampusRecording } from '../shared/recordingContracts'
import type { WorldMeta } from '../shared/simContracts'
import type { ReplayCampusBridge } from '../replayCampusBridge'
import type { WebSocketCampusBridge } from '../wsCampusBridge'
import { element, errorText, feedback, tickTime } from './controls'

const icons: Record<RecordingMarker['kind'], string> = {
  chat: '💬', appointment: '🤝', missed: '💔', poster: '📢', dream: '🌙',
}

const dayTime = (day: number, tick: number) => `第 ${day} 天 ${tickTime(tick)}`

function formatSize(bytes?: number) {
  if (bytes === undefined || !Number.isFinite(bytes)) return ''
  if (bytes < 1024) return ` · ${bytes} B`
  if (bytes < 1024 * 1024) return ` · ${(bytes / 1024).toFixed(1)} KB`
  return ` · ${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function makeButton(label: string, click: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.addEventListener('click', click)
  return button
}

function download(recording: StoredCampusRecording) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(recording)], { type: 'application/json' }))
  const a = document.createElement('a')
  const title = recording.title.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-').trim().replace(/[. ]+$/g, '').slice(0, 100)
  a.href = url
  a.download = (title || '校园录像') + '.campus-recording.json'
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function recordingHandbook(signal: AbortSignal, actions: {
  enter: (recording: CampusRecording) => void
  exit: () => void
  select: (studentId: string) => void
}) {
  const options = { signal }
  const library = element<HTMLDialogElement>('recordings-dialog')
  const reset = element<HTMLDialogElement>('reset-dialog')
  const list = element('recordings-list')
  const status = element('library-feedback')
  const resetStatus = element('reset-feedback')
  const title = element<HTMLInputElement>('recording-title')
  const file = element<HTMLInputElement>('recording-file')
  const stripToggle = element<HTMLButtonElement>('record-toggle')
  const libraryToggle = element<HTMLButtonElement>('library-record-toggle')
  const discard = element<HTMLInputElement>('reset-discard')
  const slider = element<HTMLInputElement>('replay-slider')
  const dockPlay = element<HTMLButtonElement>('replay-play')
  const bookmarks = element('replay-markers')
  const speeds = document.querySelectorAll<HTMLButtonElement>('[data-replay-speed]')
  let live: WebSocketCampusBridge | undefined
  let replay: ReplayCampusBridge | undefined
  let recording: WorldMeta['recording']
  let busy = false
  let listRequest = 0

  function renderControls() {
    const active = recording?.active === true
    const label = active ? `■ 停止录制 · ${recording?.frameCount} 帧` : '● 开始录制'
    for (const button of [stripToggle, libraryToggle]) {
      button.textContent = button === stripToggle ? (active ? '停止录制' : '录制') : label
      button.title = label
      button.setAttribute('aria-label', label)
      button.classList.toggle('recording', active)
      button.disabled = busy || !live
    }
    title.disabled = active
    element<HTMLButtonElement>('confirm-reset').disabled = busy
    element('reset-active').hidden = !active
  }

  async function run(target: HTMLElement, work: (remote: WebSocketCampusBridge) => Promise<void>) {
    const remote = live
    if (!remote || busy || replay) return
    target.textContent = ''
    busy = true
    renderControls()
    try {
      await work(remote)
    } catch (error) {
      if (live === remote && !signal.aborted) {
        target.textContent = errorText(error)
        target.hidden = false
      }
    } finally {
      busy = false
      renderControls()
    }
  }

  function recordingRow(summary: RecordingSummary) {
    const row = document.createElement('li')
    const heading = document.createElement('strong')
    heading.textContent = summary.title
    const span = document.createElement('p')
    span.textContent = `${dayTime(summary.startDay, summary.startTick)} → ${dayTime(summary.endDay, summary.endTick)} · ${summary.frameCount} 帧${formatSize(summary.fileSizeBytes)}`
    const stats = document.createElement('p')
    stats.textContent = `💬 ${summary.chatCount} 对话 · 🤝 ${summary.appointmentCount} 约会 · 🌙 ${summary.dreamCount} 梦境`
    const models = document.createElement('div')
    models.className = 'record-models'
    for (const model of new Set(Object.values(summary.modelsUsed))) {
      const badge = document.createElement('span')
      badge.textContent = model
      models.append(badge)
    }
    const controls = document.createElement('div')
    controls.className = 'record-actions'
    const edit = document.createElement('form')
    edit.hidden = true
    edit.className = 'record-edit'
    const path = '/api/recordings/' + encodeURIComponent(summary.id)
    const open = makeButton('回放', () => void run(status, async remote => {
      const stored = await remote.request<StoredCampusRecording>(path + '?compact=1', 'GET', undefined, signal)
      if (remote !== live || !library.open) return
      library.close()
      actions.enter(inflateRecording(stored))
    }))
    const rename = makeButton('重命名', () => {
      const input = document.createElement('input')
      input.required = true
      input.maxLength = 120
      input.value = summary.title
      input.setAttribute('aria-label', '新录像标题')
      const save = document.createElement('button')
      save.type = 'submit'
      save.textContent = '保存'
      edit.onsubmit = e => {
        e.preventDefault()
        void run(status, async remote => {
          await remote.request(path, 'PATCH', { title: input.value.trim() }, signal)
          await refreshList()
        })
      }
      edit.replaceChildren(input, save, cancel())
      edit.hidden = false
      input.focus()
      input.select()
    })
    const exportButton = makeButton('导出 JSON', () => void run(status, async remote => {
      const data = await remote.request<StoredCampusRecording>(path + '?compact=1', 'GET', undefined, signal)
      if (remote === live && library.open) download(data)
    }))
    function cancel() {
      return makeButton('取消', () => { edit.hidden = true })
    }
    const remove = makeButton('删除', () => {
      const label = document.createElement('span')
      label.textContent = '永久删除这份录像？'
      const confirm = makeButton('确认删除', () => void run(status, async remote => {
        await remote.request(path, 'DELETE', undefined, signal)
        await refreshList()
      }))
      edit.replaceChildren(label, cancel(), confirm)
      edit.onsubmit = e => e.preventDefault()
      edit.hidden = false
      edit.querySelector('button')?.focus()
    })
    controls.append(open, rename, exportButton, remove)
    row.append(heading, span, stats, models, controls, edit)
    return row
  }

  async function refreshList() {
    const remote = live
    if (!remote || !library.open) return
    const request = ++listRequest
    try {
      const result = await remote.request<{ recordings: RecordingSummary[] }>('/api/recordings', 'GET', undefined, signal)
      if (live !== remote || !library.open || request !== listRequest) return
      const saved = result.recordings.filter(r => r.status === 'saved')
      list.replaceChildren(...saved.map(recordingRow))
      if (!saved.length) {
        const empty = document.createElement('li')
        empty.className = 'archive-empty'
        empty.textContent = '还没有已保存的录像。'
        list.append(empty)
      }
    } catch (error) {
      if (!signal.aborted && live === remote && request === listRequest) status.textContent = errorText(error)
    }
  }

  function toggleRecording() {
    const target = library.open ? status : element('kernel-message')
    void run(target, async remote => {
      const active = recording?.active
      const path = '/api/recordings/' + (active ? 'stop' : 'start')
      const body = !active && library.open && title.value.trim() ? { title: title.value.trim() } : {}
      const result = await remote.request<RecordingSummary>(path, 'POST', body, signal)
      if (live !== remote) return
      const message = (active ? '已保存 · ' : '正在录制 · ') + result.title
      if (library.open) {
        status.textContent = message
        title.value = ''
        await refreshList()
      } else feedback(message)
    })
  }

  stripToggle.addEventListener('click', toggleRecording, options)
  element('record-form').addEventListener('submit', e => { e.preventDefault(); toggleRecording() }, options)
  element('open-recordings').addEventListener('click', () => {
    if (!live || replay) return
    status.textContent = ''
    list.replaceChildren()
    library.showModal()
    void refreshList()
  }, options)
  element('close-recordings').addEventListener('click', () => library.close(), options)
  element('import-recording').addEventListener('click', () => { if (!busy) file.click() }, options)
  file.addEventListener('change', () => {
    const selected = file.files?.[0]
    file.value = ''
    if (!selected) return
    void run(status, async remote => {
      let data: unknown
      try { data = JSON.parse(await selected.text()) }
      catch { throw new Error('无法读取录像，请选择有效的 JSON 文件。') }
      if (remote !== live || !library.open) return
      const result = await remote.request<RecordingSummary & { mapHashMismatch?: boolean }>('/api/recordings/import', 'POST', data, signal)
      if (remote !== live) return
      status.textContent = `已导入《${result.title}》` + (result.mapHashMismatch ? ' · 录像使用了不同版本的校园地图。' : '')
      await refreshList()
    })
  }, options)

  const resetForm = element<HTMLFormElement>('reset-form')
  const autoRecord = element<HTMLInputElement>('reset-record')
  element('open-reset').addEventListener('click', () => {
    if (!live || replay) return
    resetForm.reset()
    element('reset-title-row').hidden = true
    resetStatus.textContent = ''
    renderControls()
    reset.showModal()
  }, options)
  autoRecord.addEventListener('change', () => { element('reset-title-row').hidden = !autoRecord.checked }, options)
  element('cancel-reset').addEventListener('click', () => reset.close(), options)
  resetForm.addEventListener('submit', event => {
    event.preventDefault()
    void run(resetStatus, async remote => {
      const result = await remote.request<{ day: number; tickInDay: number; savedRecordingId?: string }>('/api/world/reset', 'POST', {
        startTick: Number(element<HTMLSelectElement>('reset-time').value),
        resetPersonas: element<HTMLInputElement>('reset-personas').checked,
        recordingAction: recording?.active && discard.checked ? 'discard' : 'save',
        autoRecord: autoRecord.checked,
        recordingTitle: autoRecord.checked ? element<HTMLInputElement>('reset-recording-title').value.trim() || undefined : undefined,
      }, signal)
      if (remote !== live) return
      reset.close()
      feedback(`已重置至${dayTime(result.day, result.tickInDay)}，校园时钟已暂停。` + (result.savedRecordingId ? '上一轮录像已保存。' : ''))
    })
  }, options)

  element('exit-replay').addEventListener('click', actions.exit, options)
  dockPlay.addEventListener('click', () => { if (replay?.getState().playing) replay.pause(); else replay?.play() }, options)
  element('replay-prev').addEventListener('click', () => replay?.step(-1), options)
  element('replay-next').addEventListener('click', () => replay?.step(1), options)
  for (const btn of speeds) {
    btn.addEventListener('click', () => replay?.setSpeed(Number(btn.dataset.replaySpeed) as 1 | 2 | 5 | 10), options)
  }
  slider.addEventListener('input', () => replay?.seek(slider.valueAsNumber), options)

  return (remote: WebSocketCampusBridge | undefined, current: ReplayCampusBridge | undefined, meta?: WorldMeta) => {
    const changed = current !== replay
    const previousId = recording?.id
    live = remote
    replay = current
    recording = meta?.recording
    if (previousId !== recording?.id) {
      discard.checked = false
      if (library.open && live) void refreshList()
    }
    element('open-recordings').hidden = !live
    element('open-reset').hidden = !live
    stripToggle.hidden = !live
    element('replay-banner').hidden = !replay
    element('replay-dock').hidden = !replay
    document.body.classList.toggle('in-replay', !!replay)
    if (!live) {
      if (library.open) library.close()
      if (reset.open) reset.close()
    }
    renderControls()
    if (!replay) return
    const state = replay.getState()
    element('replay-heading').textContent = '🎬 回放模式 · ' + state.title
    element('replay-time').textContent = `第 ${state.day} 天 · ${tickTime(state.tickInDay)}`
    element('replay-position').textContent = `帧 ${state.frameIndex + 1} / ${state.frameCount}`
    slider.max = String(state.frameCount - 1)
    slider.value = String(state.frameIndex)
    slider.setAttribute('aria-valuetext', dayTime(state.day, state.tickInDay))
    element<HTMLButtonElement>('replay-prev').disabled = state.frameIndex === 0
    element<HTMLButtonElement>('replay-next').disabled = state.frameIndex + 1 === state.frameCount
    dockPlay.textContent = state.playing ? '⏸' : '▶'
    dockPlay.disabled = state.frameCount < 2 && !replay.getChatLinesInSlot().length
    dockPlay.setAttribute('aria-label', state.playing ? '暂停回放' : '播放回放')
    for (const btn of speeds) btn.setAttribute('aria-pressed', String(Number(btn.dataset.replaySpeed) === state.speed))
    if (changed) {
      bookmarks.hidden = !state.markers.length
      bookmarks.replaceChildren(...state.markers.map(m => {
        const button = makeButton(`${icons[m.kind]} ${m.title}`, () => {
          replay?.seek(m.frameIndex)
          if (m.participantIds[0]) actions.select(m.participantIds[0])
        })
        button.title = dayTime(m.day, m.tickInDay) + ' · ' + m.title
        button.dataset.frame = String(m.frameIndex)
        return button
      }))
    }
    for (const button of bookmarks.querySelectorAll('button')) {
      button.setAttribute('aria-current', String(Number(button.dataset.frame) === state.frameIndex))
    }
  }
}
