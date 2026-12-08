import { hash, noise, rng } from '../pixel/noise'
import type { Flipbook } from './landmarks'
import { sprite } from './sprite'

// 花树林的立牌（默认地图的东林公园）：池心小岛上的大花树（挂着纸灯笼）、一团团花冠的小花树、深色的雪松、
// 石灯、水面的睡莲、叠水的石头、林边吃草的鹿。地图按坐标立，光从左上来。

/** 花冠的配色：从最暗的背光到最亮的受光六档 */
const BLOOM = ['#6b3252', '#96496e', '#c2668c', '#e28dab', '#f5b8ca', '#fee6ec'] as const
/** 飘落的花瓣：浅色、深色（见 petals.ts） */
export const PETAL = { pale: BLOOM[5], deep: BLOOM[3] }

const BARK = ['#2e2224', '#463230', '#5f463a', '#7c5d48', '#9a7a5c']

interface Puff {
  x: number
  y: number
  r: number
  /** 这一团整体的明暗（-0.5 背光 ～ 0.5 受光） */
  tone: number
}

/** 一团团花冠：每团是一个带噪声边缘的圆，左上亮、右下暗，右下沿压一道最暗色把相邻的团分开。
 *  按从后到前（先上后下）画，后画的盖住先画的 */
function paintPuffs(put: (x: number, y: number, c: string) => void, puffs: Puff[], seed: number) {
  const T = BLOOM
  for (const [k, p] of puffs.entries()) {
    const r = p.r
    for (let dy = -r - 1; dy <= r + 1; dy++)
      for (let dx = -r - 1; dx <= r + 1; dx++) {
        const X = Math.round(p.x + dx),
          Y = Math.round(p.y + dy)
        const n = noise(X / 2.6, Y / 2.6, seed + k * 7)
        const d = Math.hypot(dx, dy * 1.18)
        const edge = r * (0.8 + 0.34 * n)
        if (d >= edge) continue
        // 团里零星透出背后的暗处，花冠不是实心的一块
        if (d < edge - 2.5 && hash(X >> 1, Y, seed + 3) < 0.02) {
          put(X, Y, T[0])
          continue
        }
        let light = ((-dx * 0.6 - dy * 1.0) / r) * 1.05 + (n - 0.5) * 0.7 + p.tone * 1.35
        // 花是一小撮一小撮的：按 2 像素的小块再抖一下明暗
        light += (hash(X >> 1, Y >> 1, seed + 11) - 0.5) * 0.42
        let i = Math.floor(((light + 1.25) / 2.5) * 6)
        i = Math.max(0, Math.min(5, i))
        // 右下沿的暗边
        if (d > edge - 1.3 && dx * 0.6 + dy > 0) i = Math.min(i, d > edge - 0.7 ? 0 : 1)
        // 左上沿的亮边
        else if (d > edge - 1.2 && dx + dy * 1.4 < -r * 0.5) i = Math.max(i, 4)
        put(X, Y, T[i])
      }
  }
}

/** 一段树枝：从 (x, y) 朝 angle 走 len 个像素，粗 w，越走越细；左半边亮 */
function bough(
  put: (x: number, y: number, c: string) => void,
  x: number,
  y: number,
  angle: number,
  len: number,
  w: number,
  bend: number
) {
  for (let s = 0; s < len; s++) {
    x += Math.cos(angle)
    y += Math.sin(angle)
    angle += bend / len
    const width = Math.max(1, Math.round(w * (1 - (s / len) * 0.65)))
    for (let k = 0; k < width; k++) {
      const t = width === 1 ? 0.4 : k / (width - 1)
      put(x + k - width / 2, y, BARK[t < 0.3 ? 3 : t < 0.7 ? 2 : 1])
    }
  }
  return [x, y] as const
}

/** 小花树：分叉的深色树干托着五六团花，比镇上的圆冠树宽、矮，树干看得见 */
export function blossomTree(seed: number) {
  const random = rng(seed + 3)
  const big = 0.72 + random() * 0.3
  const W = Math.round(40 * big),
    H = Math.round(40 * big)
  const cx = W / 2
  return sprite(W, H, ({ px }) => {
    const put = (x: number, y: number, c: string) => px(Math.round(x), Math.round(y), c)
    const base = H - 1
    const lean = (random() - 0.5) * 0.5
    // 树干到一半分叉
    const [fx, fy] = bough(put, cx, base, -Math.PI / 2 + lean, H * 0.36, 3.4, lean * 0.6)
    px(Math.round(cx - 2), base, BARK[2])
    px(Math.round(cx + 2), base, BARK[1])
    for (const a of [-0.85, -0.2, 0.55]) {
      bough(put, fx, fy, -Math.PI / 2 + a, H * 0.26, 2, a * 0.5)
    }
    const puffs: Puff[] = []
    const n = 6 + Math.floor(random() * 3)
    for (let k = 0; k < n; k++) {
      const t = (k / (n - 1)) * 2 - 1
      const row = k % 2
      puffs.push({
        x: cx + t * W * 0.33 + (random() - 0.5) * 3,
        y: H * (0.3 + row * 0.16) + Math.abs(t) ** 2 * H * 0.12 + (random() - 0.5) * 3,
        r: W * (0.17 + random() * 0.06),
        tone: -t * 0.25 - row * 0.3 + 0.2,
      })
    }
    puffs.push({ x: cx + (random() - 0.5) * 4, y: H * 0.2, r: W * 0.2, tone: 0.3 })
    paintPuffs(
      put,
      puffs.sort((a, b) => a.y - b.y),
      seed
    )
  })
}

const CEDAR = ['#132a28', '#1b3a34', '#265040', '#34684c', '#4a825a', '#679a66']

/** 雪松：又高又瘦的深色尖塔，一层层枝往下垂、层与层之间露出暗处；立在花树背后把粉色衬出来 */
export function cedar(seed: number) {
  const random = rng(seed + 9)
  const H = 44 + Math.floor(random() * 16),
    half = 7 + Math.floor(random() * 3)
  const W = half * 2 + 3
  const cx = Math.floor(W / 2)
  return sprite(W, H, ({ px, rect }) => {
    rect(cx - 1, H - 5, 2, 5, BARK[1])
    px(cx - 1, H - 5, BARK[3])
    const tiers = Math.round(H / 6.5)
    for (let t = 0; t < tiers; t++) {
      const y0 = 1 + Math.round((t / tiers) * (H - 7))
      const y1 = 1 + Math.round(((t + 1) / tiers) * (H - 7)) + 2
      const w1 = Math.max(1.2, ((t + 1.2) / tiers) * half)
      for (let y = y0; y <= y1; y++) {
        const k = (y - y0) / (y1 - y0)
        const w = Math.round(w1 * (0.35 + 0.65 * k) + (hash(y, t, seed) - 0.5) * 1.4)
        for (let x = -w; x <= w; x++) {
          const u = x / (w + 0.5)
          let i = Math.floor(
            (0.62 - u * 0.5 - k * 0.3 + (hash(cx + x, y, seed + 1) - 0.5) * 0.5) * 6
          )
          if (k > 0.82) i = Math.min(i, 1)
          if (k < 0.2 && u < 0.2) i = Math.max(i, 4)
          px(cx + x, y, CEDAR[Math.max(0, Math.min(5, i))])
        }
      }
    }
    px(cx, 0, CEDAR[4])
  })
}

/** 石灯：石墩、石柱、镂空的灯室和一顶小石帽，帽上一点青苔；夜里灯室透出暖光，照亮脚下一小圈 */
export function stoneLantern(seed: number): Flipbook {
  const draw = (lit: boolean) =>
    sprite(9, 15, ({ px, rect }) => {
      if (lit) {
        rect(3, 5, 3, 3, '#ffd890')
        px(4, 6, '#ffffff')
        return
      }
      // 帽
      px(4, 0, '#8d887c')
      rect(3, 1, 3, 1, '#a9a396')
      rect(1, 2, 7, 1, '#bdb7a8')
      rect(0, 3, 9, 1, '#9c968a')
      px(8, 3, '#6f6a60')
      if (hash(seed, 1, 5) < 0.7) {
        px(2, 2, '#6f8a4e')
        px(3, 1, '#88a35c')
      }
      // 灯室
      rect(2, 4, 5, 5, '#8d887c')
      rect(2, 4, 1, 5, '#b3ad9f')
      rect(6, 4, 1, 5, '#6f6a60')
      rect(3, 5, 3, 3, '#ffc66e')
      px(4, 6, '#fff0c0')
      // 柱和墩
      rect(1, 9, 7, 1, '#a9a396')
      rect(3, 10, 3, 3, '#9c968a')
      px(3, 10, '#bdb7a8')
      px(5, 12, '#6f6a60')
      rect(1, 13, 7, 2, '#8d887c')
      rect(1, 13, 7, 1, '#b3ad9f')
      px(7, 14, '#6f6a60')
    })
  return {
    canvas: draw(false),
    glow: draw(true),
    frames: 1,
    fps: 1,
    light: { color: '#ffb768', reach: 130, power: 1.15, on: 0.1 },
  }
}

/** 一片睡莲：几张圆叶贴着水面（缺一个小口），一两朵花 */
export function lilyPads(seed: number) {
  const random = rng(seed + 17)
  return sprite(22, 9, ({ px, rect }) => {
    const pads = 3 + Math.floor(random() * 3)
    for (let k = 0; k < pads; k++) {
      const x = 1 + Math.floor(random() * 16),
        y = 2 + Math.floor(random() * 5)
      const w = 4 + Math.floor(random() * 2)
      rect(x, y, w, 2, '#4f8a54')
      rect(x + 1, y - 1, w - 2, 1, '#6aa863')
      rect(x + 1, y + 2, w - 2, 1, '#356b47')
      px(x + w - 2, y, '#2c5a5c')
      px(x + 1, y, '#8cc276')
      if (k < 2) {
        px(x + 2, y - 1, BLOOM[4])
        px(x + 3, y - 1, BLOOM[3])
        px(x + 2, y - 2, BLOOM[5])
        px(x + 2, y, '#f6d860')
      }
    }
  })
}
