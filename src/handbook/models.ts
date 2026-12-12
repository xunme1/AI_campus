import type { PublicLlmConfig } from '../../server/llm/config'
import type { OpenAiCompatibleClient } from '../../server/llm/client'
import type { StudentFrame } from '../shared/protocol'
import type { WebSocketCampusBridge } from '../wsCampusBridge'
import { element, errorText, labelled, providerOptions } from './controls'

type Provider = PublicLlmConfig['providers'][number]
type ProviderDraft = Provider & { apiKey?: string }

export function modelSettings(signal: AbortSignal, saved: (config: PublicLlmConfig) => void) {
  const dialog = element<HTMLDialogElement>('model-dialog')
  const form = element<HTMLFormElement>('model-form')
  const list = element('provider-list')
  const bindings = element('model-bindings')
  const controls = element<HTMLFieldSetElement>('model-controls')
  const save = element<HTMLButtonElement>('save-models')
  const status = element('model-feedback')
  const options = { signal }
  let remote: WebSocketCampusBridge | undefined
  let students: readonly StudentFrame[] = []
  let config: PublicLlmConfig | undefined
  let providers: ProviderDraft[] = []
  let persistedIds = new Set<string>()
  let session = 0
  const stats = element<HTMLDetailsElement>('model-stats')
  const rows = element('model-stats-rows')
  const refresh = element<HTMLButtonElement>('refresh-model-stats')
  const purpose = { plan: '日程', social: '社交', dream: '梦境', other: '其他' }
  async function loadStats() {
    if (!remote?.connected || !dialog.open || !stats.open) return
    const current = session
    refresh.disabled = true
    rows.textContent = '正在读取统计…'
    try {
      const data = await remote.request<ReturnType<OpenAiCompatibleClient['getStats']>>('/api/llm/stats')
      if (current !== session) return
      rows.replaceChildren(...data.map(row => {
        const item = document.createElement('p')
        const heading = document.createElement('strong')
        const name = students.find(s => s.id === row.studentId)?.name ?? row.studentId
        heading.textContent = `${name} · ${purpose[row.purpose]}　成功 ${row.succeeded} / ${row.calls} 次`
        const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' 秒'
        item.append(heading, `平均 ${seconds(row.avgMs)} · 最长 ${seconds(row.maxMs)} · 请求 ${row.httpRequests} 次`,
          document.createElement('br'), `超时 ${row.timeouts} · 失败 ${row.failed} · 取消 ${row.cancelled} · 重试 ${row.retries}`)
        return item
      }))
      if (!data.length) rows.textContent = '本次启动后还没有已结束的模型调用。'
    } catch (error) {
      if (current === session) rows.textContent = errorText(error)
    } finally {
      if (current === session) refresh.disabled = false
    }
  }
  stats.addEventListener('toggle', loadStats, options)
  refresh.addEventListener('click', loadStats, options)

  function unbindProvider(id: string) {
    if (!config) return
    if (config.defaultProviderId === id) config.defaultProviderId = undefined
    for (const [studentId, boundId] of Object.entries(config.studentProviders)) {
      if (boundId === id) delete config.studentProviders[studentId]
    }
  }

  function renderBindings() {
    if (!config) return
    const select = (name: string, id: string, value: string, fallback: string) => {
      const field = document.createElement('select')
      field.name = id
      providerOptions(field, providers, value, fallback)
      field.addEventListener('change', () => {
        if (!config) return
        if (!id) config.defaultProviderId = field.value || undefined
        else if (field.value) config.studentProviders[id] = field.value
        else delete config.studentProviders[id]
      })
      return labelled(name, field)
    }
    bindings.replaceChildren(select('默认服务', '', config.defaultProviderId ?? '', '本地确定性规划'),
      ...students.map(s => select(s.name, s.id, config!.studentProviders[s.id] ?? '', '跟随默认服务')))
  }

  function providerEditor(provider: ProviderDraft, expanded = false) {
    const details = document.createElement('details')
    details.open = expanded
    const summary = document.createElement('summary')
    summary.textContent = provider.name || '新服务'
    const fields = document.createElement('div')
    fields.className = 'provider-fields'
    for (const [key, title] of [
      ['name', '服务名称'], ['model', '模型名称'], ['baseUrl', '接口地址'], ['apiKey', 'API 密钥'],
    ] as const) {
      const input = document.createElement('input')
      input.type = key === 'apiKey' ? 'password' : key === 'baseUrl' ? 'url' : 'text'
      input.autocomplete = key === 'apiKey' ? 'new-password' : 'off'
      input.required = key !== 'apiKey'
      input.value = provider[key] ?? ''
      if (key === 'apiKey') input.placeholder = provider.hasApiKey ? provider.apiKeyPreview + '（留空保留）' : '本地无密钥服务可留空'
      if (key === 'baseUrl') input.placeholder = 'http://127.0.0.1:11434/v1'
      input.addEventListener('input', () => {
        if (key === 'apiKey' && !input.value) delete provider.apiKey
        else provider[key] = input.value
        if (key === 'name') {
          summary.textContent = provider.name || '新服务'
          renderBindings()
        }
      })
      input.addEventListener('invalid', () => { details.open = true })
      const label = labelled(title, input)
      if (key === 'baseUrl' || key === 'apiKey') label.className = 'wide'
      fields.append(label)
    }
    const actions = document.createElement('div')
    actions.className = 'provider-actions wide'
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'provider-delete'
    remove.textContent = '删除服务'
    remove.addEventListener('click', async () => {
      if (!config) return
      if (!persistedIds.has(provider.id)) {
        providers = providers.filter(item => item.id !== provider.id)
        unbindProvider(provider.id)
        details.remove()
        renderBindings()
        status.textContent = '已移除未保存的服务草稿。'
        return
      }
      if (!remote?.connected) return
      const current = session
      controls.disabled = save.disabled = true
      status.textContent = '正在删除服务…'
      try {
        const result = await remote.request<PublicLlmConfig>('/api/llm/providers/' + encodeURIComponent(provider.id), 'DELETE')
        if (current !== session) return
        persistedIds = new Set(result.providers.map(item => item.id))
        providers = providers.filter(item => item.id !== provider.id)
        unbindProvider(provider.id)
        details.remove()
        renderBindings()
        saved(result)
        status.textContent = `已删除服务「${provider.name || provider.id}」。`
      } catch (error) {
        if (current === session) status.textContent = errorText(error)
      } finally {
        if (current === session) controls.disabled = save.disabled = false
      }
    })
    actions.append(remove)
    fields.append(actions)
    details.append(summary, fields)
    return details
  }

  async function open() {
    if (!remote?.connected) return
    const current = ++session
    controls.disabled = save.disabled = true
    status.textContent = '读取配置中…'
    dialog.showModal()
    try {
      const next = await remote.request<PublicLlmConfig>('/api/llm/config')
      if (current !== session) return
      config = next
      providers = next.providers.map(item => ({ ...item }))
      persistedIds = new Set(next.providers.map(item => item.id))
      list.replaceChildren(...providers.map(p => providerEditor(p)))
      renderBindings()
      controls.disabled = save.disabled = false
      status.textContent = ''
    } catch (error) {
      if (current === session) status.textContent = errorText(error)
    }
  }

  element('open-model-settings').addEventListener('click', open, options)
  element('close-model-dialog').addEventListener('click', () => dialog.close(), options)
  dialog.addEventListener('close', () => {
    session++
    stats.open = false
    rows.replaceChildren()
    providers = []
    persistedIds = new Set()
    config = undefined
    list.replaceChildren()
    bindings.replaceChildren()
  }, options)
  element('add-provider').addEventListener('click', () => {
    const provider = { id: crypto.randomUUID(), name: '', model: '', baseUrl: '', hasApiKey: false, apiKeyPreview: '' }
    providers.push(provider)
    const editor = providerEditor(provider, true)
    list.append(editor)
    editor.querySelector('input')?.focus()
    renderBindings()
  }, options)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (!remote?.connected || !config) return
    const current = session
    controls.disabled = save.disabled = true
    status.textContent = '正在保存…'
    try {
      const result = await remote.request<PublicLlmConfig>('/api/llm/config', 'PUT', { ...config, providers })
      if (current !== session) return
      saved(result)
      dialog.close()
    } catch (error) {
      if (current === session) status.textContent = errorText(error)
    } finally {
      if (current === session) controls.disabled = save.disabled = false
    }
  }, options)
  return (bridge: WebSocketCampusBridge | undefined, peers: readonly StudentFrame[]) => {
    remote = bridge
    students = peers
    element('open-model-settings').hidden = !bridge
    if (!bridge && dialog.open) dialog.close()
  }
}
