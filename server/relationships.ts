import type { StudentPersona } from '../src/shared/students'
import { DEFAULT_STATE_DIR, readState, writeState } from './stateFiles'

export interface Relationship {
  targetId: string
  targetName: string
  familiarity: number
  affinity: number
  tag: string
  memo: string
  lastUpdatedDay: number
  history: { day: number; note: string; affinityDelta: number; source?: 'dream' | 'social'; dayId?: string }[]
}

export type RelationshipMatrix = Record<string, Record<string, Relationship>>
export interface RelationshipPatch {
  affinity?: number
  familiarity?: number
  affinityDelta?: number
  familiarityDelta?: number
  day?: number
  tag?: string
  memo?: string
}

function score(value: number, min: number) {
  if (!Number.isFinite(value)) throw new Error('关系分数必须为有限数值')
  return Math.max(min, Math.min(100, value))
}

const classmateMemo = (peer: StudentPersona) => `${peer.name}，${peer.major}专业，开学通识课上认过脸。`

function classmates(personas: readonly StudentPersona[], saved?: RelationshipMatrix): RelationshipMatrix {
  return Object.fromEntries(personas.map(person => [person.id,
    Object.fromEntries(personas.filter(peer => peer.id !== person.id).map(peer => [peer.id, saved?.[person.id]?.[peer.id] ?? {
      targetId: peer.id, targetName: peer.name, familiarity: 8, affinity: 0, tag: '同学',
      memo: classmateMemo(peer), lastUpdatedDay: 1, history: [],
    }]))]))
}

export class RelationshipStore {
  private relationships: RelationshipMatrix
  constructor(personas: readonly StudentPersona[], private readonly stateDir: string | null = DEFAULT_STATE_DIR) {
    const saved = readState<RelationshipMatrix>(stateDir, 'relationships.json')
    this.relationships = classmates(personas, saved)
    if (!saved) writeState(stateDir, 'relationships.json', this.relationships)
  }

  getRelationships(studentId: string) {
    if (!Object.hasOwn(this.relationships, studentId)) throw new Error('找不到这位同学')
    return structuredClone(this.relationships[studentId])
  }

  all() { return structuredClone(this.relationships) }

  reset(personas: readonly StudentPersona[]) {
    const next = classmates(personas)
    writeState(this.stateDir, 'relationships.json', next)
    this.relationships = next
  }

  refreshPersona(persona: StudentPersona) {
    const next = this.all()
    for (const row of Object.values(next)) {
      const entry = row[persona.id]
      if (!entry) continue
      entry.targetName = persona.name
      if (!entry.history.length) entry.memo = classmateMemo(persona)
    }
    writeState(this.stateDir, 'relationships.json', next)
    this.relationships = next
  }

  updateRelationship(studentId: string, peerId: string, patch: RelationshipPatch, source?: 'dream' | 'social', dayId?: string) {
    const row = this.getRelationships(studentId)
    if (!Object.hasOwn(row, peerId)) throw new Error('关系对象必须是另一位校园同学')
    const previous = row[peerId]
    const day = patch.day ?? previous.lastUpdatedDay
    if (!Number.isSafeInteger(day) || day < 1) throw new Error('关系记录的日期无效')
    // If a process stopped between updating a relationship and archiving the dream,
    // replaying the same night must never double-count the interaction.
    if (source && previous.history.some(h => h.source === source && h.day === day && h.dayId === dayId)) return previous
    const affinity = score(patch.affinity ?? previous.affinity + (patch.affinityDelta ?? 0), -100)
    const familiarity = score(patch.familiarity ?? previous.familiarity + (patch.familiarityDelta ?? 0), 0)
    const memo = patch.memo ?? previous.memo
    row[peerId] = {
      ...previous, affinity, familiarity, memo, tag: patch.tag ?? previous.tag, lastUpdatedDay: day,
      history: [...previous.history, { day, note: memo, affinityDelta: affinity - previous.affinity, source, dayId }],
    }
    const next = { ...this.relationships, [studentId]: row }
    writeState(this.stateDir, 'relationships.json', next)
    this.relationships = next
    return structuredClone(row[peerId])
  }
}
