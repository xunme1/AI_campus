import type { Atlas } from 'town-shared/mapDocument'
import { PIXEL } from '../grid'
import type { FountainLook } from './fountain'
import { hash } from '../pixel/noise'
import { planter, reeds, rock, signpost } from './parkPieces'
import {
  blossomTree,
  cedar,
  lilyPads,
  stoneLantern,
} from './groveArt'

/** 立牌照亮脚下一圈地面（火盆、霓虹招牌）：颜色、照多远（地图单位）、亮度倍数，
 *  on 是天黑到什么程度亮起来（0～1，同路灯） */
export interface StandeeLight {
  color: string
  reach: number
  power?: number
  on?: number
}

/** 逐帧动画的立牌：canvas 是横排 frames 帧的图集，每秒 fps 帧循环播放 */
export interface Flipbook {
  canvas: HTMLCanvasElement
  /** 自发光图集（和 canvas 一样大）：白天微亮，夜里像打了灯 */
  glow?: HTMLCanvasElement
  frames: number
  fps: number
  light?: StandeeLight
  /** 花木：随风摆；高过 60 个贴图像素的大树，脚下的灯光越往上越暗（树顶留在月色里） */
  plant?: boolean
  /** 灯：自发光的部分天黑才亮（不给时白天也微亮） */
  lamp?: boolean
  /** 在这些点上加一团光晕：[横向偏移（贴图像素）, 离地多少贴图像素, 光晕大小（地图单位）] */
  halos?: [number, number, number][]
  /** 落花：花瓣从花冠里飘下来（见 petals.ts）。r 是花冠半径，low～high 是花冠离地多高（地图单位），count 片；
   *  afloat 是身边的水面上再浮多少片 */
  sheds?: { r: number; low: number; high: number; count: number; afloat?: number }
  /** 入夜身边聚多少只萤火虫，散在多大半径里（地图单位） */
  swarm?: { r: number; count: number }
}

export interface LandmarkSprite {
  /** 立牌底边中点（地图坐标） */
  x: number
  y: number
  canvas: HTMLCanvasElement
  /** 逐帧动画的立牌（见 Flipbook）：canvas 是图集，另带帧数、帧率和自发光图集 */
  frames?: number
  fps?: number
  glow?: HTMLCanvasElement
  light?: StandeeLight
  /** 以下几项同 Flipbook */
  plant?: boolean
  lamp?: boolean
  halos?: [number, number, number][]
  sheds?: Flipbook['sheds']
  swarm?: Flipbook['swarm']
  /** 蹲到这栋房子（或只看不进的楼）的墙顶上 */
  on?: string
}

/** 一种风格的户外立牌：各类地点放什么、栈桥边停什么船、桥上堆什么、野地和外圈散落什么 */
export interface LandmarkSet {
  /** 一种户外地点在自己的区域里放哪些立牌：[贴图或逐帧动画, 相对区域中心的偏移（地图像素）, 能不能立在水上]。
   *  按区域的 kind 挑，区域指定了 landmark 就按它挑。落到水上的一般拉回岸上，第四项为 true 的照立
   *  （冰钓小屋立在冻住的海上） */
  plans: Record<string, (seed: number) => [HTMLCanvasElement | Flipbook, number, number, boolean?][]>
  /** 公园（没有 decor、没指定地标的 park 区域）正中的凉亭搭成立体的（见 pixel/pavilions.ts），
   *  这些区域不再立 plans.park 的立牌；地图按坐标立的 park 立牌照旧（旧地图里的） */
  pavilion?: boolean
  /** 喷泉区域的喷泉是立体的（见 fountain.ts），这里选样子：流水、冻住，还是干涸 */
  fountain: FountainLook
}

export const VILLAGE_LANDMARKS: LandmarkSet = {
  pavilion: true,
  fountain: 'flowing',
  plans: {
    planter: (seed) => [[planter(seed), 0, 0]],
    reeds: (seed) => [[reeds(seed), 0, 0]],
    rock: (seed) => [[rock(seed), 0, 0]],
    signpost: (seed) => [[signpost(seed), 0, 0]],
    // 花树林（见 groveArt.ts），地图按坐标立：大花树落花、入夜聚萤火虫，灯笼和石灯天黑才亮
    blossom: (seed) => [
      [
        {
          canvas: blossomTree(seed),
          frames: 1,
          fps: 1,
          plant: true,
          sheds: { r: 90, low: 60, high: 170, count: 14 },
        },
        0,
        0,
      ],
    ],
    cedar: (seed) => [[{ canvas: cedar(seed), frames: 1, fps: 1, plant: true }, 0, 0]],
    lantern: (seed) => [[{ ...stoneLantern(seed), lamp: true, halos: [[0, 8, 60]] }, 0, 0]],
    lily: (seed) => [[lilyPads(seed), 0, 0]],
  },
}

/** 左右翻过来的立牌：逐帧动画每一帧各自翻，帧的顺序不变 */
function mirrored(art: HTMLCanvasElement | Flipbook): HTMLCanvasElement | Flipbook {
  const flip = (c: HTMLCanvasElement, frames: number) => {
    const out = document.createElement('canvas')
    out.width = c.width
    out.height = c.height
    const ctx = out.getContext('2d')!
    const fw = c.width / frames
    for (let f = 0; f < frames; f++) {
      ctx.save()
      ctx.translate((f + 1) * fw, 0)
      ctx.scale(-1, 1)
      ctx.drawImage(c, f * fw, 0, fw, c.height, 0, 0, fw, c.height)
      ctx.restore()
    }
    return out
  }
  if (art instanceof HTMLCanvasElement) return flip(art, 1)
  return {
    ...art,
    canvas: flip(art.canvas, art.frames),
    glow: art.glow && flip(art.glow, art.frames),
  }
}

/** 地图按坐标立的立牌（Atlas 的 standees）：照风格包 plans 里的名字画，不占区域格子，
 *  落在水上（干海床、冰面）也照立。种子按立牌的位置取，挪动一件不影响别的 */
export function mapStandees(
  atlas: Atlas,
  seed: number,
  set: LandmarkSet
): LandmarkSprite[] {
  const out: LandmarkSprite[] = []
  for (const s of atlas.standees ?? []) {
    const plan = s.kind === 'court' ? undefined : set.plans[s.kind]
    if (!plan) continue
    const own = Math.floor(hash(Math.round(s.x), Math.round(s.y), seed + 41) * 1e6)
    for (const [art, dx, dy] of plan(own)) {
      const x = s.x + (s.flip ? -dx : dx) * PIXEL,
        y = s.y + dy * PIXEL
      const drawn = s.flip ? mirrored(art) : art
      out.push({
        x,
        y,
        ...(drawn instanceof HTMLCanvasElement ? { canvas: drawn } : drawn),
        ...(s.on ? { on: s.on } : {}),
      })
    }
  }
  return out
}
