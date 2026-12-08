import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import ts from 'typescript'
import { basicEvents } from '../src/events/catalog/basic.ts'
import { campusEvents } from '../src/events/catalog/campus.ts'
import { socialEvents } from '../src/events/catalog/social.ts'
import { formatEventSource, POSE_KINDS } from '../src/dev/eventSource.ts'

const catalogFile = 'src/events/catalog/custom.ts'
const builtIns = new Set([...basicEvents, ...campusEvents, ...socialEvents].map((event) => event.id))
const idPattern = /^[a-z][a-z0-9_]*$/
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0
const positiveInt = (value) => Number.isSafeInteger(value) && value >= 1
const strings = (value) => Array.isArray(value) && value.every(nonempty)
const optional = (value, test) => value === undefined || test(value)
const boolean = (value) => typeof value === 'boolean'
const string = (value) => typeof value === 'string'

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function check(condition, message) {
  if (!condition) fail(400, message)
}

function plainObject(value, fields, label) {
  check(isObject(value), `${label} 必须是对象`)
  const extra = Object.keys(value).find((key) => !fields.includes(key))
  check(extra === undefined, `${label} 含有不支持的字段 ${extra}`)
}

function validateDraft(draft, localeIds, existing) {
  plainObject(draft, ['id', 'name', 'category', 'description', 'scope', 'timing', 'interruptible',
    'parameters', 'effects', 'visual', 'status'], '事件')
  check(typeof draft.id === 'string' && idPattern.test(draft.id), 'id 必须为小写 snake_case，并以字母开头')
  check(nonempty(draft.name), '请填写事件名称')
  check(['basic', 'solo', 'social', 'group', 'world'].includes(draft.category), '无效的事件分类 category')
  check(optional(draft.description, string), 'description 必须为文本')
  check(optional(draft.status, (v) => v === 'ready' || v === 'draft'), 'status 必须为 draft 或 ready')
  check(optional(draft.interruptible, boolean), 'interruptible 必须为布尔值')

  const { scope, timing, visual } = draft
  if (scope?.kind === 'global') {
    plainObject(scope, ['kind', 'requireOtherAgent'], 'scope')
  } else {
    plainObject(scope, ['kind', 'locales', 'props', 'requireOtherAgent', 'minParticipants', 'maxParticipants'], 'scope')
    check(scope.kind === 'locales' && strings(scope.locales) && scope.locales.length, '请至少选择一个可用地点')
    for (const rule of scope.locales) {
      const known = rule.endsWith('*') ? localeIds.some((id) => id.startsWith(rule.slice(0, -1))) : localeIds.includes(rule)
      check(known, `未知的校园地点 ${rule}`)
    }
    check(optional(scope.props, strings), 'scope.props 必须是道具列表')
    check(optional(scope.minParticipants, positiveInt) && optional(scope.maxParticipants, positiveInt)
      && (scope.minParticipants === undefined || scope.maxParticipants === undefined || scope.minParticipants <= scope.maxParticipants),
    '参与人数范围无效')
  }
  check(optional(scope.requireOtherAgent, boolean), 'requireOtherAgent 必须为布尔值')

  if (timing?.kind === 'fixed') {
    plainObject(timing, ['kind', 'slots'], 'timing')
    check(positiveInt(timing.slots), '固定帧数 slots 必须为正整数')
  } else if (timing?.kind === 'bounded') {
    plainObject(timing, ['kind', 'minSlots', 'maxSlots'], 'timing')
    check(positiveInt(timing.minSlots) && positiveInt(timing.maxSlots) && timing.minSlots <= timing.maxSlots,
      '时间范围必须为正整数，且最小帧数不能超过最大帧数')
  } else {
    check(timing?.kind === 'dynamic' && existing, '新事件的 timing 必须为 fixed 或 bounded')
    plainObject(timing, ['kind', 'description'], 'timing')
    check(nonempty(timing.description) && field(nested(existing.object, 'timing'), 'computeSlots'), '动态耗时需要原有的 computeSlots 函数')
  }

  plainObject(visual, ['verb', 'poseHint', 'propAnchor', 'bubbleTemplate', 'visualNotes'], 'visual')
  check(nonempty(visual.verb), '请填写动作词 visual.verb')
  check(optional(visual.poseHint, (v) => POSE_KINDS.includes(v)), '无效的 poseHint')
  check(['propAnchor', 'bubbleTemplate', 'visualNotes'].every((key) => optional(visual[key], string)), '道具、气泡与画面说明必须为文本')

  if (draft.parameters !== undefined) {
    check(isObject(draft.parameters), 'parameters 必须为参数对象')
    for (const [key, spec] of Object.entries(draft.parameters)) {
      check(/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key),
        `无效的参数名 ${key}`)
      check(!(key === 'slots' && timing.kind === 'bounded'), '范围耗时会自动生成 slots 参数')
      plainObject(spec, ['type', 'description', 'required', 'enum', 'minimum', 'maximum', 'itemsType'], `参数 ${key}`)
      check(['string', 'integer', 'number', 'boolean', 'array'].includes(spec.type) && string(spec.description),
        `请检查参数 ${key} 的类型和说明`)
      check(optional(spec.required, boolean) && optional(spec.minimum, Number.isFinite) && optional(spec.maximum, Number.isFinite)
        && optional(spec.enum, (v) => Array.isArray(v) && v.every((n) => string(n) || Number.isFinite(n)))
        && optional(spec.itemsType, (v) => ['string', 'integer', 'number'].includes(v)), `参数 ${key} 的约束无效`)
    }
  }
  if (draft.effects !== undefined) {
    const deltas = ['energyDeltaPerSlot', 'hungerDeltaPerSlot', 'energyDeltaOnFinish', 'hungerDeltaOnFinish']
    plainObject(draft.effects, [...deltas, 'relationDeltaRange'], 'effects')
    check(deltas.every((key) => optional(draft.effects[key], Number.isFinite)), '需求数值变化必须是有限数字')
    check(optional(draft.effects.relationDeltaRange, (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)),
      '关系数值范围必须包含两个数字')
  }

  return {
    id: draft.id, name: draft.name.trim(), category: draft.category, description: draft.description ?? '',
    scope, timing, interruptible: draft.interruptible ?? true,
    parameters: draft.parameters, effects: draft.effects,
    visual: { ...visual, visualNotes: visual.visualNotes ?? '' }, status: draft.status ?? 'draft',
  }
}

function field(object, key) {
  return object?.properties.find((prop) => prop.name?.text === key)
}

function nested(object, key) {
  const child = field(object, key)?.initializer
  return child && ts.isObjectLiteralExpression(child) ? child : undefined
}

// Change only the requested array element. Other events, imports and handwritten hooks stay in source form.
function readCatalog(source) {
  const file = ts.createSourceFile(catalogFile, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const declarations = file.statements.filter(ts.isVariableStatement).flatMap((s) => [...s.declarationList.declarations])
  const array = declarations.find((d) => d.name.getText(file) === 'customEvents')?.initializer
  if (file.parseDiagnostics.length || !array || !ts.isArrayLiteralExpression(array)) {
    fail(409, '无法读取 customEvents 数组，请在代码中检查 custom.ts 后重试')
  }
  const records = new Map()
  for (const call of array.elements) {
    const object = ts.isCallExpression(call) && call.expression.getText(file) === 'defineEvent' && call.arguments[0]
    const id = object && ts.isObjectLiteralExpression(object) && field(object, 'id')?.initializer
    if (!id || !ts.isStringLiteral(id) || records.has(id.text)) {
      fail(409, 'customEvents 需要使用带有唯一字符串 id 的 defineEvent 对象')
    }
    records.set(id.text, { call, object })
  }
  return { array, records }
}

function indent(text, pad) {
  return text.split('\n').map((line) => pad + line).join('\n')
}

// Keep executable fields in place when a developer has implemented a previously declarative draft.
function editedObject(draft, old) {
  const expr = indent(formatEventSource(draft), '  ')
  const file = ts.createSourceFile('draft.ts', expr, ts.ScriptTarget.Latest, true)
  const object = file.statements[0].expression.arguments[0]
  const changes = []
  function copy(source, target, keys) {
    if (!source || !target) return
    const props = keys.map((key) => field(source, key)).filter(Boolean)
    if (!props.length) return
    const startOfClose = expr.lastIndexOf('\n', target.end - 1) + 1
    const padding = expr.slice(startOfClose, target.end - 1) + '  '
    const extra = props.map((prop) => padding + prop.getText() + ',\n').join('')
    changes.push([startOfClose, extra])
  }
  copy(old, object, ['isAvailable', 'validateArgs', 'handlers'])
  if (draft.timing.kind === 'dynamic') copy(nested(old, 'timing'), nested(object, 'timing'), ['computeSlots'])
  const oldVisual = nested(old, 'visual')
  const bubble = field(oldVisual, 'bubbleTemplate')
  if (bubble && draft.visual.bubbleTemplate === undefined && !(bubble.initializer && ts.isStringLiteralLike(bubble.initializer))) {
    copy(oldVisual, nested(object, 'visual'), ['bubbleTemplate'])
  }
  let body = expr.slice(object.getStart(), object.end)
  for (const [offset, extra] of changes.sort((a, b) => b[0] - a[0])) {
    const pos = offset - object.getStart()
    body = body.slice(0, pos) + extra + body.slice(pos)
  }
  return body
}

function updateCatalog(source, method, id, data, originalId, newOnly, localeIds) {
  for (const key of [id, originalId]) {
    if (builtIns.has(key)) fail(409, `「${key}」是内置事件，请先复制为新事件`)
  }
  const { array, records } = readCatalog(source)
  const current = records.get(originalId ?? id)
  if (!current && (originalId !== undefined || method === 'DELETE')) fail(404, '自定义事件不存在')
  if (method === 'DELETE') {
    const start = current.call.getFullStart()
    const after = source.slice(current.call.end)
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, after)
    const offset = scanner.scan() === ts.SyntaxKind.CommaToken ? scanner.getTokenEnd() : 0
    let result = source.slice(0, start) + after.slice(offset)
    if (records.size === 1) result = result.replace(/(customEvents[^=]*=\s*)\[\s*\]/, '$1[]')
    return result
  }
  if ((newOnly || (originalId !== undefined && id !== originalId)) && records.has(id)) {
    fail(409, `自定义事件 id「${id}」已存在`)
  }

  const draft = validateDraft(data, localeIds, current)
  if (current) {
    const replacement = editedObject(draft, current.object)
    return source.slice(0, current.object.getStart()) + replacement + source.slice(current.object.end)
  }
  const last = array.elements.at(-1)
  const code = indent(formatEventSource(draft), '  ')
  if (!last && !source.slice(array.getStart() + 1, array.end - 1).trim()) {
    return source.slice(0, array.getStart()) + '[\n' + code + ',\n]' + source.slice(array.end)
  }
  // Keep comments between the final element and the closing bracket.
  const close = array.end - 1
  let head = source.slice(0, close)
  if (last && !array.elements.hasTrailingComma) head = head.slice(0, last.end) + ',' + head.slice(last.end)
  return head.trimEnd() + '\n' + code + ',\n' + source.slice(close)
}

async function readJSON(req) {
  check(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''), '请使用 application/json 提交事件')
  let size = 0
  const parts = []
  for await (const part of req) {
    size += part.length
    if (size > 256 * 1024) fail(413, '事件内容超过 256 KB')
    parts.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch {
    fail(400, '无效的 JSON 请求体')
  }
}

export function eventStudioApi() {
  return {
    name: 'campus-dev-event-api',
    apply: 'serve',
    configureServer(server) {
      const file = resolve(server.config.root, catalogFile)
      const topology = resolve(server.config.root, 'public/campus_topology.json')
      let pending = Promise.resolve()
      server.middlewares.use(async (req, res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        if (!path.startsWith('/__dev/events/')) return next()
        const send = (status, json) => {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify(json))
        }
        try {
          if (req.headers.origin && URL.parse(req.headers.origin)?.host !== req.headers.host) fail(403, '只接受同源的开发请求')
          const saving = req.method === 'POST' && path === '/__dev/events/save'
          const deleting = req.method === 'DELETE' && /^\/__dev\/events\/[a-z][a-z0-9_]*$/.test(path)
          if (!saving && !deleting) fail(405, '不支持的事件接口或请求方式')
          const data = saving ? await readJSON(req) : undefined
          const id = saving ? data?.id : path.slice('/__dev/events/'.length)
          const originalId = saving ? req.headers['x-event-original-id'] : undefined
          const newOnly = req.headers['if-none-match'] === '*'
          const edit = pending.then(async () => {
            const source = await readFile(file, 'utf8')
            const localeIds = saving ? JSON.parse(await readFile(topology, 'utf8')).locales.map((l) => l.id) : []
            const updated = updateCatalog(source, req.method, id, data, originalId, newOnly, localeIds)
            const temp = file + '.' + randomUUID() + '.tmp'
            try {
              await writeFile(temp, updated, { flag: 'wx' })
              await rename(temp, file)
            } finally {
              await rm(temp, { force: true })
            }
          })
          pending = edit.catch(() => {})
          await edit
          send(200, saving ? { ok: true, file: catalogFile } : { ok: true })
        } catch (error) {
          if (!error.status) server.config.logger.error(`[dev-event-api] ${error.message}`)
          send(error.status ?? 500, { ok: false, error: error.status ? error.message : '写入事件目录时出错，请检查开发服务日志' })
        }
      })
    },
  }
}
