import type { StudentPersona } from '../src/shared/students'
import type { OpenAiCompatibleClient } from './llm/client'
import { buildDreamPrompts } from './llm/prompts'
import type { DayRecord, DreamSummary, EnvironmentMemory, MemoryStore } from './memoryStore'
import type { Relationship, RelationshipStore } from './relationships'

interface DreamInput {
  persona: StudentPersona
  day: number
  memory: MemoryStore
  relationships: RelationshipStore
  client?: Pick<OpenAiCompatibleClient, 'complete'>
  advanceDay?: boolean
  signal?: AbortSignal
}

interface SocialImpression {
  peerId: string
  affinityDelta: number
  familiarityDelta?: number
  tag?: string
  memo: string
}

interface Reflection {
  dreamSummary: string
  fuzzyHighlights: string[]
  unresolvedWishes: string[]
  relationshipUpdates: SocialImpression[]
}

function impression(event: EnvironmentMemory): string | undefined {
  switch (event.eventId) {
    case 'attend_class': return '课堂笔记里好像还留着几句老师的话'
    case 'eat_at_canteen': return typeof event.details.dish === 'string' ? `还记得食堂那份${event.details.dish}` : '食堂里热乎乎的'
    case 'study_in_library': return typeof event.details.book === 'string' ? `《${event.details.book}》的书名还记得` : '在阅览室安静了一会儿'
    case 'read_bulletin_board': return '公告栏上挤着好几张通知'
    case 'post_campus_bulletin': return '把海报贴上墙时松了口气'
    case 'drink_at_cafe': return '咖啡厅里坐一会儿还挺舒服'
    case 'jog_at_sports_field': return '好像还记得绕操场跑步的感觉'
    case 'class_attendance': return event.details.status === 'skipped' ? '有堂课没赶上' : undefined
  }
}

function fallback(memory: DayRecord, relationships: Record<string, Relationship>): Reflection {
  const updates = new Map<string, SocialImpression>()
  for (const dialogue of memory.dialogueMemories) {
    const strained = /争吵|吵架|冷战|不愉快/.test(dialogue.summary)
    for (const peerId of dialogue.peerIds) {
      if (!relationships[peerId]) continue
      updates.set(peerId, { peerId, affinityDelta: strained ? -1 : 1, familiarityDelta: 2,
        memo: dialogue.summary.slice(0, 85) || '今天聊了几句，比之前熟悉了一点。' })
    }
  }

  const highlights = [...new Set(memory.environmentMemories.map(impression).filter((s): s is string => !!s))].slice(-3)
  if (updates.size) {
    const names = [...updates.keys()].map(id => relationships[id].targetName).join('、')
    highlights.push(`跟${names}说过话，具体的句子有点模糊了`)
  }
  if (!highlights.length) {
    highlights.push(memory.todaySchedule.some(step => step.eventId === 'sleep_in_dorm' && step.status !== 'planned')
      ? '回到寝室睡了一觉' : '这天过得有些模糊')
  }
  if (highlights.length === 1) highlights.push('顺序有点记不清了')
  return { dreamSummary: `我隐约记得，${highlights.join('，')}。`, fuzzyHighlights: highlights,
    unresolvedWishes: [], relationshipUpdates: [...updates.values()] }
}

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const nonempty = (x: unknown): x is string => typeof x === 'string' && !!x.trim()
const shortList = (value: unknown, min: number, max: number): value is string[] => Array.isArray(value) &&
  value.length >= min && value.length <= max && value.every(nonempty)
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

function parseReflection(raw: unknown, baseline: Reflection): Reflection {
  if (!object(raw) || !nonempty(raw.dreamSummary) || !shortList(raw.fuzzyHighlights, 2, 4) ||
      !shortList(raw.unresolvedWishes, 0, 2) || !Array.isArray(raw.relationshipUpdates)) return baseline

  // A model can only revise impressions of peers the day's dialogue records identify.
  const peers = new Map(baseline.relationshipUpdates.map(update => [update.peerId, update]))
  for (const update of raw.relationshipUpdates) {
    if (!object(update) || typeof update.peerId !== 'string' || !peers.has(update.peerId) ||
        !finite(update.affinityDelta) || !nonempty(update.memo)) continue
    peers.set(update.peerId, { peerId: update.peerId, affinityDelta: update.affinityDelta, memo: update.memo,
      ...(nonempty(update.tag) ? { tag: update.tag } : {}),
      familiarityDelta: finite(update.familiarityDelta) ? update.familiarityDelta : 1 })
  }
  return { dreamSummary: raw.dreamSummary, fuzzyHighlights: raw.fuzzyHighlights,
    unresolvedWishes: raw.unresolvedWishes, relationshipUpdates: [...peers.values()] }
}

export async function dream_consolidate({ persona, day, memory, relationships, client, advanceDay = true, signal }: DreamInput): Promise<DreamSummary> {
  signal?.throwIfAborted()
  const current = memory.active(persona.id)
  const previous = current.dreamSummaries.find(dream => dream.nightOfDay === day)
  if (previous) {
    if (current.day === day && advanceDay) memory.archiveNight(persona.id, previous, true)
    return previous
  }
  const archive = current.day === day ? undefined : memory.archivedDay(persona.id, day)
  if (day !== current.day && !archive) throw new Error('找不到需要回顾的日期')
  const active = archive ? { ...current, ...archive } : current
  const peers = relationships.getRelationships(persona.id)
  let reflection = fallback(active, peers)
  if (client) {
    try {
      const messages = buildDreamPrompts({ persona, day, memory: active, relationships: peers })
      const reply = await client.complete(persona.id, { messages }, signal)
      reflection = parseReflection(reply.json, reflection)
    } catch {
      // Offline, timed-out and malformed replies all use the same observed experiences.
    }
  }
  signal?.throwIfAborted()
  for (const update of reflection.relationshipUpdates) {
    const interactions = active.dialogueMemories.filter(d => d.peerIds.includes(update.peerId))
    const credited = interactions.every(d => peers[update.peerId].history.some(h => h.source === 'social' && h.dayId === d.id))
    relationships.updateRelationship(persona.id, update.peerId,
      { ...update, familiarityDelta: credited ? 0 : update.familiarityDelta, day }, 'dream', active.dayId)
  }
  const dream: DreamSummary = { nightOfDay: day, summary: reflection.dreamSummary,
    fuzzyHighlights: reflection.fuzzyHighlights, unresolvedWishes: reflection.unresolvedWishes,
    createdAt: new Date().toISOString() }
  if (archive) memory.saveArchivedDream(persona.id, dream)
  else memory.archiveNight(persona.id, dream, advanceDay)
  return dream
}
