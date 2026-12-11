import type { PublicLlmConfig } from '../../server/llm/config'

export function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error('缺少界面元素 ' + id)
  return found as T
}

export function providerOptions(select: HTMLSelectElement, providers: PublicLlmConfig['providers'], value: string, fallback: string) {
  select.replaceChildren(new Option(fallback, ''), ...providers.map(p =>
    new Option((p.name || '新服务') + (p.enabled === false ? '（已停用）' : ''), p.id)))
  select.value = value
}

export function labelled(title: string, control: HTMLElement) {
  const label = document.createElement('label')
  label.append(title, control)
  return label
}

export function feedback(message: string) {
  const target = element('kernel-message')
  target.textContent = message
  target.hidden = !message
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : '校园内核未响应'
}

export function tickTime(tick: number, slotMinutes = 10) {
  const minutes = tick * slotMinutes
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':')
}
