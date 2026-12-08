import type { VillagerLook } from './protocol'

const LOOK_PREFIX = 'look:'
/** 长相编号里的字段顺序：同一套长相不管字段先后，编号都一样，头像只出一次图 */
const LOOK_KEYS: (keyof VillagerLook)[] = [
  'hair',
  'outfit',
  'hair_color',
  'hair_tip',
  'eye_color',
  'skin',
  'top',
  'bottom',
  'accent',
  'collar',
  'apron',
  'belt',
  'ornament',
  'headband',
  'hat',
  'ahoge',
  'clip',
  'beard',
  'headwear',
  'face',
  'beard_style',
  'held',
  'pattern',
]

/** 捏过的长相当出图编号用 */
export function lookKey(look: VillagerLook): string {
  const tidy: Record<string, unknown> = {}
  for (const key of LOOK_KEYS) {
    const value = look[key]
    if (value !== undefined && value !== false) tidy[key] = value
  }
  return LOOK_PREFIX + JSON.stringify(tidy)
}

/** 长相编号读回长相；不是长相编号或写坏了返回 undefined */
export function decodeLookKey(key: string): VillagerLook | undefined {
  if (!key.startsWith(LOOK_PREFIX)) return undefined
  try {
    const look = JSON.parse(key.slice(LOOK_PREFIX.length)) as VillagerLook
    return typeof look.hair === 'string' && typeof look.outfit === 'string' ? look : undefined
  } catch {
    return undefined
  }
}
