import * as THREE from 'three'
import { mixHex } from '../pixel/noise'
import type { GroundPalette } from '../themes/types'

const POST_GAP = 8

/** 一点点攒起来的几何：四边形按给的法线自动定绕向，分材质记成几组 */
export class Mesher {
  private pos: number[] = []
  private nor: number[] = []
  private uv: number[] = []
  private col: number[] = []
  private index: number[][] = []

  quad(
    corners: [number, number, number][],
    normal: [number, number, number],
    uvs: [number, number][],
    group: number,
    colors?: [number, number, number][]
  ) {
    const base = this.pos.length / 3
    corners.forEach((c, k) => {
      this.pos.push(...c)
      this.nor.push(...normal)
      this.uv.push(...uvs[k])
      this.col.push(...(colors?.[k] ?? [1, 1, 1]))
    })
    const [a, b, , d] = corners
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const facing =
      (e1[1] * e2[2] - e1[2] * e2[1]) * normal[0] +
      (e1[2] * e2[0] - e1[0] * e2[2]) * normal[1] +
      (e1[0] * e2[1] - e1[1] * e2[0]) * normal[2]
    const list = (this.index[group] ??= [])
    if (facing >= 0) list.push(base, base + 1, base + 2, base, base + 2, base + 3)
    else list.push(base, base + 2, base + 1, base, base + 3, base + 2)
  }

  build() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    const all: number[] = []
    this.index.forEach((list, group) => {
      if (!list?.length) return
      g.addGroup(all.length, list.length, group)
      for (const index of list) all.push(index)
    })
    g.setIndex(all)
    return g
  }
}

/** 托梁的侧面：一像素一列横着重复，上半亮下半暗，每隔 POST_GAP 一颗螺栓 */
export function sideCanvas(G: GroundPalette) {
  const canvas = document.createElement('canvas')
  canvas.width = POST_GAP
  canvas.height = 2
  const ctx = canvas.getContext('2d')!
  for (let u = 0; u < POST_GAP; u++) {
    ctx.fillStyle =
      u === 3 ? mixHex(G.plankLine, '#000000', 0.3) : mixHex(G.plank[1], '#1d2a2a', 0.25)
    ctx.fillRect(u, 0, 1, 1)
    ctx.fillStyle = mixHex(G.plank[0], '#1d2a2a', 0.5)
    ctx.fillRect(u, 1, 1, 1)
  }
  return canvas
}
