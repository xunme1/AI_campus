import { defaultPersonas, type StudentPersona } from '../src/shared/students'
import type { VillagerLook } from '../src/shared/protocol'
import { DEFAULT_STATE_DIR, readState, writeState } from './stateFiles'

const textFields = new Set(['name', 'major', 'personality', 'habits', 'speakingStyle', 'bio', 'customNotes'])
const colorFields = new Set(['top', 'bottom', 'hair_color', 'hair_tip', 'eye_color', 'skin', 'accent', 'collar', 'apron', 'belt', 'ornament', 'headband'])
const lookChoices: Record<string, string[]> = {
  hair: 'short spiky split crop bob long parted bun ponytail twintail afro mohawk bald twin_buns curls scallion m_bangs m_long'.split(' '),
  outfit: 'jacket coat cardigan dress apron book suit overalls tee hoodie robe clown space armor skeleton tiger_skirt bellyband kasaya bikini swim_trunks general'.split(' '),
  headwear: 'cat_ears bunny_ears horns antennae halo crown top_hat wizard_hat chef_hat circlet pig_ears aureole scholar_cap topknot_crown feather_crown official_hat'.split(' '),
  face: 'glasses sunglasses eye_patch clown_nose monkey_face pig_snout forehead_dot'.split(' '),
  beard_style: ['long', 'bushy', 'goatee'],
  held: 'fan guandao snake_spear spear halberd golden_staff rake'.split(' '),
}
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isColor = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

function updateLook(current: VillagerLook, patch: unknown): VillagerLook {
  if (!isObject(patch)) throw new Error('外观需要是对象')
  for (const [key, value] of Object.entries(patch)) {
    if (colorFields.has(key) && isColor(value)) continue
    if (Object.hasOwn(lookChoices, key) && typeof value === 'string' && lookChoices[key].includes(value)) continue
    if (['hat', 'ahoge', 'clip', 'beard'].includes(key) && typeof value === 'boolean') continue
    if (key === 'pattern' && isObject(value) && ['top', 'bottom'].includes(String(value.on)) &&
        isColor(value.color) && Array.isArray(value.rows) && value.rows.length === 4 &&
        value.rows.every(row => typeof row === 'string' && /^[#.]{4}$/.test(row))) continue
    throw new Error(`外观字段 ${key} 的值无效`)
  }
  return { ...current, ...structuredClone(patch) }
}

function applyPatch(current: StudentPersona, patch: unknown): StudentPersona {
  if (!isObject(patch)) throw new Error('请提交人设字段')
  const next = structuredClone(current)
  for (const [key, value] of Object.entries(patch)) {
    if (textFields.has(key) && typeof value === 'string' && (value.trim() || key === 'customNotes')) {
      Object.assign(next, { [key]: value.trim() })
    } else if (key === 'gender' && (value === '男' || value === '女')) {
      next.gender = value
    } else if (key === 'hobbies' && Array.isArray(value) && value.every(x => typeof x === 'string' && x.trim())) {
      next.hobbies = value.map(x => x.trim())
    } else if (key === 'initiative' || key === 'receptivity' || key === 'observation') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100)
        throw new Error('倾向应为 0 到 100 的整数')
      next[key] = value
    } else if (key === 'wakeTick' && typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 144) {
      next.wakeTick = value
    } else if (key === 'dorm' && typeof value === 'string' && defaultPersonas.some(p => p.dorm === value)) {
      next.dorm = value
    } else if (key === 'look') {
      next.look = updateLook(next.look, value)
    } else {
      throw new Error(`人设字段 ${key} 无效，请检查名称和取值`)
    }
  }
  return next
}

export class PersonaStore {
  private overrides: Record<string, Partial<StudentPersona>>
  constructor(private readonly stateDir: string | null = DEFAULT_STATE_DIR) {
    this.overrides = readState(stateDir, 'personas.json') ?? {}
  }

  get(id: string) {
    const base = defaultPersonas.find(p => p.id === id)
    if (!base) throw new Error('找不到这位同学')
    return applyPatch(base, this.overrides[id] ?? {})
  }

  all() { return defaultPersonas.map(p => this.get(p.id)) }

  reset() {
    writeState(this.stateDir, 'personas.json', {})
    this.overrides = {}
  }

  update(id: string, patch: unknown) {
    const next = applyPatch(this.get(id), patch)
    const base = defaultPersonas.find(p => p.id === id)!
    const overrides = Object.fromEntries(Object.entries(next).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(base[key as keyof StudentPersona])))
    writeState(this.stateDir, 'personas.json', { ...this.overrides, [id]: overrides })
    this.overrides[id] = overrides
    return next
  }
}
