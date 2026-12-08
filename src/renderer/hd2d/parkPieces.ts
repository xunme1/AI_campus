import { hash, mixHex } from '../pixel/noise'
import { sprite } from './sprite'

// 公园和海边的小摆设：长椅、遮阳伞和躺椅、花箱、芦苇、石头、投币望远镜、路口的指路牌。
// 地图按坐标立（Atlas 的 standees），只给画面看，不是道具，村民不用它们。
// 一个贴图像素对应一个地图像素，光从左上来：左边亮、右边暗。

const SHADE = '#2a2230'
const LIGHT = '#fff6e6'

/** 石砌花箱：箱子上沿一道亮边，里面一丛高低不一的花 */
export function planter(seed: number) {
  const flowers = ['#e8687a', '#f2c64e', '#f4efe2', '#b07cd0', '#ef8c4a']
  return sprite(18, 11, ({ px, rect }) => {
    for (let k = 0; k < 70; k++) {
      const x = 1 + Math.floor(hash(k, 1, seed) * 16)
      const top = 1 + Math.round(Math.abs(x - 8.5) / 3)
      const y = top + Math.floor(hash(k, 2, seed) * (6 - top))
      const leaf = hash(k, 3, seed)
      px(
        x,
        y,
        leaf < 0.5 ? (x > 12 ? '#3f6a3a' : '#5a8a4a') : leaf < 0.62 ? '#77a65a' : flowers[k % 5]
      )
    }
    rect(0, 5, 18, 1, '#e8e0cf')
    rect(0, 6, 18, 4, '#bcb3a2')
    rect(14, 6, 4, 4, '#a29a8a')
    rect(0, 6, 2, 4, '#cfc6b5')
    rect(0, 10, 18, 1, '#857d6f')
  })
}

/** 池边一丛芦苇和香蒲：细长的叶子往两边歪，几根顶着褐色的蒲棒 */
export function reeds(seed: number) {
  return sprite(12, 16, ({ px, line, rect }) => {
    for (let k = 0; k < 9; k++) {
      const x = 1 + Math.floor(hash(k, 1, seed) * 10)
      const top = 1 + Math.floor(hash(k, 2, seed) * 8)
      const lean = Math.round((hash(k, 3, seed) - 0.5) * 4)
      line(x, 15, x + lean, top, k % 3 ? '#6f8f4a' : '#93ad5f')
      if (k % 3 === 0) {
        rect(x + lean, top, 1, 3, '#7a4e2e')
        px(x + lean, top, '#9a6a42')
      }
    }
  })
}

/** 一块圆石头：左上亮、右下暗，顶上一片青苔 */
export function rock(seed: number) {
  const w = 9 + Math.floor(hash(seed, 1, 7) * 5)
  return sprite(w, 7, ({ px }) => {
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < w; x++) {
        const dx = (x + 0.5 - w / 2) / (w / 2),
          dy = (y + 0.5 - 7) / 7
        if (dx * dx + dy * dy > 1) continue
        let c = dx < -0.3 && dy < -0.5 ? '#b8b2a4' : dx > 0.35 || dy > -0.2 ? '#7a7468' : '#9a9486'
        if (dy < -0.6 && hash(x, y, seed) < 0.6)
          c = hash(x, y, seed + 1) < 0.5 ? '#6f8a4e' : '#88a35c'
        px(x, y, c)
      }
  })
}

/** 路口的木指路牌：一根立柱，上面钉两块箭头木牌（一块朝左一块朝右），柱脚一丛草 */
export function signpost(seed: number) {
  return sprite(16, 20, ({ px, rect }) => {
    rect(7, 2, 2, 18, '#7a5434')
    px(7, 2, '#9e7449')
    rect(8, 2, 1, 18, '#563a24')
    const board = (y: number, left: boolean, tone: string) => {
      const x0 = left ? 1 : 6
      rect(x0, y, 9, 3, tone)
      rect(x0, y, 9, 1, mixHex(tone, LIGHT, 0.25))
      rect(x0, y + 2, 9, 1, mixHex(tone, SHADE, 0.25))
      // 箭头尖
      px(left ? 0 : 15, y + 1, tone)
      for (let x = x0 + 2; x < x0 + 7; x += 2) px(x, y + 1, '#5a3e26')
    }
    board(3, true, '#c9a472')
    board(8, false, '#b8925f')
    for (let k = 0; k < 10; k++)
      px(
        4 + Math.floor(hash(k, 1, seed) * 8),
        17 + Math.floor(hash(k, 2, seed) * 3),
        k % 3 ? '#5a8a4a' : '#77a65a'
      )
  })
}
