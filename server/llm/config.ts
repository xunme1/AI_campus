import { randomUUID } from 'node:crypto'
import { DEFAULT_STATE_DIR, readState, writeState } from '../stateFiles'
import { assertTeamUrl } from '../teamFetch'

export interface LlmProviderConfig {
  id: string
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  apiKeyEnv?: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  enabled?: boolean
}

export interface LlmConfig {
  providers: LlmProviderConfig[]
  defaultProviderId?: string
  studentProviders: Record<string, string>
  maxConcurrency: number
}

export interface PublicLlmConfig extends Omit<LlmConfig, 'providers'> {
  revision?: string
  providers: (Omit<LlmProviderConfig, 'apiKey'> & { hasApiKey: boolean; apiKeyPreview: string })[]
}

const filename = 'llm-config.json'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('模型配置应为 JSON 对象。')
  return value as Record<string, unknown>
}

function requiredText(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`请填写${label}。`)
  return value.trim()
}

function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new Error(`${label}必须为正整数。`)
  return value
}

function parseProvider(input: unknown): LlmProviderConfig {
  const raw = object(input)
  const id = requiredText(raw.id, '模型配置 ID')
  const name = requiredText(raw.name, '服务名称')
  const model = requiredText(raw.model, '模型名称')
  let url: URL
  try { url = new URL(requiredText(raw.baseUrl, '服务地址')) }
  catch { throw new Error('服务地址必须是有效的 HTTP 或 HTTPS 地址。') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('服务地址仅接受 HTTP 或 HTTPS，不可含凭据、查询参数或片段。')
  }
  const provider: LlmProviderConfig = { id, name, model, baseUrl: url.href.replace(/\/+$/, '') }
  if (raw.apiKey !== undefined) {
    if (typeof raw.apiKey !== 'string') throw new Error('API 密钥必须为文本。')
    provider.apiKey = raw.apiKey.trim()
  }
  if (raw.apiKeyEnv !== undefined) {
    if (typeof raw.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(raw.apiKeyEnv)) {
      throw new Error('密钥环境变量名称无效。')
    }
    provider.apiKeyEnv = raw.apiKeyEnv
  }
  if (raw.temperature !== undefined) {
    if (typeof raw.temperature !== 'number' || !Number.isFinite(raw.temperature) || raw.temperature < 0 || raw.temperature > 2) {
      throw new Error('temperature 应为 0 到 2 的数字。')
    }
    provider.temperature = raw.temperature
  }
  if (raw.maxTokens !== undefined) provider.maxTokens = positiveInteger(raw.maxTokens, 'maxTokens')
  if (raw.timeoutMs !== undefined) {
    provider.timeoutMs = positiveInteger(raw.timeoutMs, 'timeoutMs')
    if (provider.timeoutMs > 2_147_483_647) throw new Error('timeoutMs 超出计时器范围。')
  }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') throw new Error('enabled 必须为布尔值。')
    provider.enabled = raw.enabled
  }
  return provider
}

function envProvider(env: NodeJS.ProcessEnv): LlmProviderConfig | undefined {
  if (!(env.LLM_BASE_URL && env.LLM_MODEL) && !env.OPENAI_API_KEY) return
  return parseProvider({
    id: 'env-default', name: '环境变量服务', baseUrl: env.LLM_BASE_URL || 'https://api.openai.com/v1',
    model: env.LLM_MODEL || 'gpt-4o-mini',
    apiKeyEnv: env.LLM_API_KEY ? 'LLM_API_KEY' : env.OPENAI_API_KEY ? 'OPENAI_API_KEY' : undefined,
  })
}

export class LlmConfigStore {
  private readonly team: boolean
  private revision = randomUUID()
  private config: LlmConfig
  private readonly stateDir: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly fromEnv?: LlmProviderConfig

  constructor({ stateDir = DEFAULT_STATE_DIR, env = process.env, team = false }:
      { stateDir?: string | null; env?: NodeJS.ProcessEnv; team?: boolean } = {}) {
    this.stateDir = stateDir
    this.team = team
    this.env = team ? {} : env
    this.fromEnv = envProvider(this.env)
    const saved = readState<unknown>(stateDir, filename)
    this.config = this.parse(saved ?? { providers: [], studentProviders: {} })
  }

  private parse(input: unknown, previous?: LlmConfig): LlmConfig {
    const raw = object(input)
    if (!Array.isArray(raw.providers)) throw new Error('providers 必须为数组。')
    const providers = raw.providers.map(parseProvider)
    const registerEnv = this.fromEnv && !providers.some(p => p.id === this.fromEnv!.id)
    if (registerEnv) providers.push({ ...this.fromEnv! })
    const ids = new Set(providers.map(p => p.id))
    if (ids.size !== providers.length) throw new Error('服务 ID 不可重复。')
    if (previous) {
      for (const provider of providers) {
        const prior = previous.providers.find(p => p.id === provider.id && p.baseUrl === provider.baseUrl)
        if (prior && provider.apiKey === undefined) provider.apiKey = prior.apiKey
        // An HTTP edit can retain an existing binding. New environment bindings come from the local file.
        if (provider.apiKeyEnv && provider.apiKeyEnv !== prior?.apiKeyEnv) {
          if (provider.apiKeyEnv === previous.providers.find(p => p.id === provider.id)?.apiKeyEnv) delete provider.apiKeyEnv
          else throw new Error('请在本地 llm-config.json 中为该服务指定密钥环境变量。')
        }
      }
    }
    const assignments = Object.entries(object(raw.studentProviders ?? {})).map(([id, route]) => {
      if (typeof route !== 'string' || !ids.has(route)) throw new Error('学生绑定的服务不存在。')
      return [id, route] as const
    })
    // Seed a default on first registration; a later explicit choice of local planning survives restart.
    const defaultProviderId = raw.defaultProviderId === undefined && !previous && registerEnv
      ? this.fromEnv?.id : raw.defaultProviderId ?? undefined
    if (defaultProviderId !== undefined && (typeof defaultProviderId !== 'string' || !ids.has(defaultProviderId))) {
      throw new Error('默认服务不存在。')
    }
    const maxConcurrency = positiveInteger(raw.maxConcurrency ?? Number(this.env.LLM_MAX_CONCURRENCY || 3), '最大并发数')
    if (this.team) {
      if (providers.length > 32 || maxConcurrency > 6) throw new Error('共享校园最多配置 32 个服务，并发数上限为 6。')
      for (const p of providers) {
        assertTeamUrl(p.baseUrl)
        if (p.apiKeyEnv) throw new Error('协作模式不支持环境变量绑定。')
        if (!p.apiKey || p.apiKey.length < 8 || p.apiKey.length > 2048 || !/^[!-~]+$/.test(p.apiKey)) {
          throw new Error('新增服务或更换接口地址需提供新的 API 密钥，长度为 8 至 2048 个可见英文字符。')
        }
        if (p.name.length > 128 || p.id.length > 128 || p.model.length > 256 || p.baseUrl.length > 1024 ||
            (p.maxTokens ?? 0) > 65536 || (p.timeoutMs ?? 0) > 120000) throw new Error('模型配置超出共享校园的长度或资源限制。')
      }
      const visible = JSON.stringify([providers.map(({ apiKey, ...rest }) => rest), assignments])
      if (providers.some(p => visible.includes(JSON.stringify(p.apiKey).slice(1, -1)))) {
        throw new Error('请只在密钥栏填写 API 密钥。')
      }
    }
    return { providers, defaultProviderId, studentProviders: Object.fromEntries(assignments), maxConcurrency }
  }

  get maxConcurrency() { return this.config.maxConcurrency }

  providerIdFor(studentId: string) {
    return Object.hasOwn(this.config.studentProviders, studentId)
      ? this.config.studentProviders[studentId] : this.config.defaultProviderId
  }

  private key(provider: LlmProviderConfig) {
    return provider.apiKey ?? (provider.apiKeyEnv ? this.env[provider.apiKeyEnv] : undefined)
  }

  /** Used by the archive writer and decision log to redact user-authored text. */
  secretValues(): string[] {
    return this.config.providers.flatMap(provider => {
      const key = this.key(provider)
      return key ? [key] : []
    })
  }

  /** Server-side only. HTTP and WS consumers must use getPublic(). */
  resolve(studentId: string): LlmProviderConfig | undefined {
    const provider = this.config.providers.find(p => p.id === this.providerIdFor(studentId) && p.enabled !== false)
    if (provider) return { ...provider, apiKey: this.key(provider) }
  }

  getPublic(): PublicLlmConfig {
    const providers = this.config.providers.map(provider => {
      const { apiKey: _secret, ...visible } = provider
      const key = this.key(provider)
      const apiKeyPreview = !key ? '' : this.team ? '已配置' : key.length <= 4 ? '••••' : `••••…${key.slice(-4)}`
      return { ...visible, hasApiKey: Boolean(key), apiKeyPreview }
    })
    return { ...this.config, studentProviders: { ...this.config.studentProviders }, providers,
      ...(this.team && { revision: this.revision }) }
  }

  private checkRevision(revision: unknown) {
    if (this.team && revision !== this.revision) throw new Error('其他成员已更新模型配置，请重新打开配置后再编辑。')
  }

  replace(input: unknown): PublicLlmConfig {
    this.checkRevision(object(input).revision)
    const next = this.parse(input, this.config)
    writeState(this.stateDir, filename, { ...next, defaultProviderId: next.defaultProviderId ?? null })
    this.config = next
    this.revision = randomUUID()
    return this.getPublic()
  }

  removeProvider(id: string, revision?: unknown): PublicLlmConfig {
    this.checkRevision(revision)
    if (!this.config.providers.some(provider => provider.id === id)) {
      throw new Error('找不到指定的模型服务。')
    }
    if (this.fromEnv && id === this.fromEnv.id) {
      throw new Error('环境变量自动注册的服务不能在此删除，请先移除对应环境变量。')
    }
    const providers = this.config.providers.filter(provider => provider.id !== id)
    const defaultProviderId = this.config.defaultProviderId === id ? undefined : this.config.defaultProviderId
    const studentProviders = Object.fromEntries(
      Object.entries(this.config.studentProviders).filter(([, providerId]) => providerId !== id),
    )
    const next: LlmConfig = { ...this.config, providers, defaultProviderId, studentProviders }
    writeState(this.stateDir, filename, { ...next, defaultProviderId: next.defaultProviderId ?? null })
    this.config = next
    this.revision = randomUUID()
    return this.getPublic()
  }
}
