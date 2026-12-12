import type { Point } from '../campusRoutes'
import type { CampusActivity } from './activities'

export type CampusWeather = 'clear' | 'cloudy' | 'rain' | 'snow'

export type NeedBand = 'steady' | 'mild' | 'urgent' | 'collapse'
/** 四项身体需求；判断用它，need 是显示用的名字 */
export type NeedKind = 'fullness' | 'energy' | 'water' | 'health'
export type AgentState =
  | 'dead'
  | 'fault'
  | 'budget'
  | 'stale'
  | 'rescue'
  | 'chatting'
  | 'interacting'
  | 'reflecting'
  | 'thinking'
  | 'acting'
  | 'waiting'
  | 'undecided'
  | 'manual'
  | 'unconfigured'
  | 'no_model'
export type HairStyle =
  | 'short'
  | 'spiky'
  | 'split'
  | 'crop'
  | 'bob'
  | 'long'
  | 'parted'
  | 'bun'
  | 'ponytail'
  | 'twintail'
  | 'afro'
  | 'mohawk'
  | 'bald'
  | 'twin_buns'
  | 'curls'
  /** 大葱头：一把叶子似的头发往上竖 */
  | 'scallion'
  /** M 刘海：齐耳短发，刘海下沿是锯齿的 M */
  | 'm_bangs'
  /** M 刘海长发：垂到腰，耳边往外翘 */
  | 'm_long'
export type Outfit =
  | 'jacket'
  | 'coat'
  | 'cardigan'
  | 'dress'
  | 'apron'
  | 'book'
  | 'suit'
  | 'overalls'
  | 'tee'
  | 'hoodie'
  | 'robe'
  | 'clown'
  | 'space'
  | 'armor'
  | 'skeleton'
  | 'tiger_skirt'
  | 'bellyband'
  | 'kasaya'
  | 'bikini'
  | 'swim_trunks'
  | 'general'
/** 草帽以外头上戴的：耳朵、角、触角、光环、王冠、几种帽子，以及紧箍、猪耳朵、佛光 */
export type Headwear =
  | 'cat_ears'
  | 'bunny_ears'
  | 'horns'
  | 'antennae'
  | 'halo'
  | 'crown'
  | 'top_hat'
  | 'wizard_hat'
  | 'chef_hat'
  | 'circlet'
  | 'pig_ears'
  | 'aureole'
  | 'scholar_cap'
  | 'topknot_crown'
  | 'feather_crown'
  | 'official_hat'
/** 脸上戴的 */
export type FaceGear =
  | 'glasses'
  | 'sunglasses'
  | 'eye_patch'
  | 'clown_nose'
  | 'monkey_face'
  | 'pig_snout'
  | 'forehead_dot'
/** 络腮胡以外的胡子：长须、虬髯、山羊胡 */
export type BeardStyle = 'long' | 'bushy' | 'goatee'
/** 手里拿的：羽扇和几样兵器 */
export type HeldItem =
  'fan' | 'guandao' | 'snake_spear' | 'spear' | 'halberd' | 'golden_staff' | 'rake'
/** 捏人：发型、衣服、颜色（#rrggbb）、配饰和衣服上 4×4 的花纹；领口、围裙、腰带、发饰缺省用默认色或点缀色 */
export interface VillagerLook {
  hair: HairStyle
  outfit: Outfit
  hair_color: string
  /** 发梢颜色：有这一项头发从发根渐变到它 */
  hair_tip?: string
  eye_color: string
  skin: string
  top: string
  bottom: string
  accent: string
  collar?: string
  apron?: string
  belt?: string
  ornament?: string
  /** 头巾颜色；有这一项就戴头巾 */
  headband?: string
  /** 草帽；和 headwear 只能有一个 */
  hat?: boolean
  ahoge?: boolean
  clip?: boolean
  beard?: boolean
  headwear?: Headwear
  face?: FaceGear
  /** 络腮胡以外的胡子；和 beard 只能有一样 */
  beard_style?: BeardStyle
  held?: HeldItem
  pattern?: LookPattern
}
/** 衣服上的花纹：4 行 × 4 个字符，# 是花纹色，. 露出衣服原色；平铺在上衣或下装上 */
export interface LookPattern {
  on: 'top' | 'bottom'
  color: string
  rows: string[]
}

/** A student's visible state. Positions use absolute, unfolded map coordinates. */
export interface RosterMember {
  id: string
  name: string
  appearance: { look: VillagerLook }
  at: [number, number]
  /** Occupied prop, or null for a free-standing member. Legacy placements may omit this to interact by coordinate. */
  seatPropId?: string | null
  verb: string
  /** World-space point to face when stationary. */
  faceToward?: [number, number]
  route?: readonly string[]
  thought?: { sim_minutes: number; text: string; line: string }
}

export interface ResidentEntry {
  locale: string
  member: RosterMember
}

export interface StudentFrame {
  id: string
  name: string
  gender: '男' | '女'
  major: string
  dorm: string
  look: VillagerLook
  /** Locale ID and unfolded map coordinates, including inside buildings. */
  locale: string
  position: Point
  /** The occupied prop in this locale. Inherited by kernel snapshots. */
  seatPropId?: string
  faceToward?: Point
  appointmentId?: string
  chatPartnerId?: string
  status: string
  /** Catalog verb for the HD-2D pose. */
  verb?: string
  destination?: string
  /** Ordered topology edge IDs for the planned walk. */
  route: readonly string[]
  thought?: { sequence: number; text: string }
}

/** Complete serializable snapshot. tick is a transport sequence, including sub-tick walking frames. */
export interface CampusWorldFrame {
  activities?: readonly CampusActivity[]
  tick: number
  /** Place residents immediately after a discontinuous change of time or source. */
  snap?: boolean
  minutes: number
  weather: CampusWeather
  students: readonly StudentFrame[]
}
