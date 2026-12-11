import * as THREE from 'three'
import { mixHex, rng } from '../pixel/noise'
import { Mesher } from './mesher'
import { pixelMaterial } from './pixelSampling'
import { texture } from './standee'

/** 地块的中心、可用外廓和楼层数，采用校园路网的世界坐标。 */
export interface CityLot {
  x: number
  z: number
  width: number
  depth: number
  floors: number
  seed: number
}

// 商住楼用浅色窗套和阳台，办公楼用窄框幕墙。每一款立面都配有自己的屋顶和店铺雨棚。
const styles = [
  { wall: '#c48a6e', trim: '#eed1a4', awning: '#437776', roof: '#827675' },
  { wall: '#e1c8a4', trim: '#fff1d5', awning: '#bd6045', roof: '#8d9994' },
  { wall: '#a3b4a3', trim: '#f1e5c7', awning: '#4e7763', roof: '#718084' },
  { wall: '#d6b59d', trim: '#f4debf', awning: '#597596', roof: '#877977' },
  { wall: '#b6c0c2', trim: '#f1eddf', awning: '#b87542', roof: '#75868d' },
  { wall: '#93aab8', trim: '#cedeeb', awning: '#547188', roof: '#657a8b' },
  { wall: '#c4c5ba', trim: '#f1e9dc', awning: '#617477', roof: '#79848b' },
  { wall: '#83a6a9', trim: '#bad5d4', awning: '#3b636c', roof: '#697f84' },
]
const OFFICE = 5
const CELL = 14
const MAX_FLOORS = 10
const MAX_BAYS = 8
const TILE_W = MAX_BAYS * CELL + 4
const TILE_H = MAX_FLOORS * CELL + 4
const ROOF_Y = (MAX_BAYS - 2) * TILE_H
const W = TILE_W * styles.length
const H = ROOF_Y + TILE_W

type UV = [number, number][]
function uv(x: number, y: number, w: number, h: number): UV {
  const left = (x + 0.5) / W, right = (x + w - 0.5) / W
  const top = 1 - (y + 0.5) / H, bottom = 1 - (y + h - 0.5) / H
  return [[left, bottom], [right, bottom], [right, top], [left, top]]
}

// 取白色像素画纯色构件。发光贴图对应位置为黑，屋顶和雨棚不会跟着窗户发亮。
const solid = uv(0, 0, 1, 1)
function streetMaterial() {
  function surface(fill: string) {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = fill
    ctx.fillRect(0, 0, W, H)
    return ctx
  }
  const day = surface('#ffffff'), lights = surface('#000000')
  function rect(x: number, y: number, w: number, h: number, color: string) {
    day.fillStyle = color
    day.fillRect(x, y, w, h)
  }
  // 一张图集按窗列数分行。不同高度截取同一立面的下半段，始终保留地面层店铺。
  styles.forEach(({ wall, trim, roof }, i) => {
    const office = i >= OFFICE
    const random = rng(876 + i)
    const ox = i * TILE_W + 2
    const shadow = mixHex(wall, '#3a424f', 0.32)
    for (let bays = 3; bays <= MAX_BAYS; bays++) {
      const bottom = (bays - 2) * TILE_H - 2
      for (let floor = 0; floor < MAX_FLOORS; floor++) {
        const y = bottom - (floor + 1) * CELL
        const shop = floor === 0
        for (let bay = 0; bay < bays; bay++) {
          const x = ox + bay * CELL
          const entry = shop && bay === Math.floor(bays / 2)
          const gap = shop || office ? 1 : 3
          const gx = x + gap, gy = y + (shop ? 3 : office ? 1 : 3)
          const gw = CELL - 2 * gap, gh = shop ? (entry ? 11 : 9) : office ? 11 : 7
          rect(x, y, CELL, CELL, wall)
          rect(x, y, CELL, shop ? 3 : 1, shadow)
          if (i === 0) {
            for (let j = 0; j < 6; j++)
              rect(x + Math.floor(random() * 11), y + j * 2 + 1, 3, 1, random() < 0.5 ? shadow : '#cd957a')
          }
          if (office) rect(x, y, 1, CELL, trim)
          else rect(gx - 1, gy - 1, gw + 2, gh + 2, trim)
          const glass = office ? ['#7394ac', '#648699', '#8aabb7'] : ['#536877', '#536472', '#819aa1']
          rect(gx, gy, gw, gh, glass[Math.floor(random() * 3)])
          rect(gx, gy, gw, 1, '#405564')
          rect(gx + 1, gy + 1, gw - 2, 2, office ? '#9fb9c6' : '#90a6ac')
          if (random() < (shop ? 0.82 : office ? 0.27 : 0.46)) {
            lights.fillStyle = random() < 0.7 ? '#ffca74' : '#ffe1ac'
            lights.fillRect(gx + 1, gy + 1, gw - 2, gh - 1)
            lights.clearRect(x + 7, gy + 1, 1, gh - 1)
          }
          rect(x + 7, gy, 1, gh, office || shop ? '#546e79' : trim)
          if (!entry) {
            rect(gx - 1, gy + gh, gw + 2, 1, trim)
            rect(gx - 1, gy + gh + 1, gw + 2, 1, shadow)
          }
          if (!shop && !office && random() < 0.19) {
            rect(gx + 1, gy + gh - 1, 5, 2, '#945949')
            rect(gx, gy + gh - 2, 7, 1, '#547549')
            rect(gx + 2, gy + gh - 3, 3, 1, '#86a25a')
          }
        }
      }
    }
    // 屋面压顶和内侧阴影，散布防水卷材接缝、排水沟与检修盖。
    const y = ROOF_Y + 2, size = TILE_W - 4
    const dark = mixHex(roof, '#314354', 0.35)
    rect(ox, y, size, size, trim)
    rect(ox + 2, y + 2, size - 4, size - 4, dark)
    rect(ox + 4, y + 5, size - 7, size - 8, roof)
    for (let j = 12; j < size - 6; j += 14) {
      rect(ox + j, y + 5, 1, size - 8, mixHex(roof, trim, 0.11))
      rect(ox + 4, y + j, size - 7, 1, mixHex(roof, dark, 0.32))
    }
    rect(ox + 8, y + 8, 12, 12, dark)
    rect(ox + 9, y + 9, 10, 10, mixHex(roof, trim, 0.32))
  })
  return pixelMaterial(new THREE.MeshLambertMaterial({
    vertexColors: true, map: texture(day.canvas), emissiveMap: texture(lights.canvas),
    emissive: 0xffffff, emissiveIntensity: 0,
  }))
}

function building(m: Mesher, lot: CityLot, distant = false) {
  const { x, z } = lot
  const random = rng(lot.seed)
  const floors = THREE.MathUtils.clamp(Math.round(lot.floors), 1, MAX_FLOORS)
  const office = floors >= 7 || (floors >= 4 && random() < 0.28)
  const i = office ? OFFICE + Math.floor(random() * (styles.length - OFFICE)) : Math.floor(random() * OFFICE)
  const { trim, awning, roof } = styles[i]
  const floorH = 90 + 6 * Math.floor(random() * 5)
  const top = floors * floorH
  const w = lot.width - 64, d = lot.depth - 64
  const roofUV = uv(i * TILE_W + 2, ROOF_Y + 2, TILE_W - 4, TILE_W - 4)
  const wallUV = (span: number) => {
    const n = THREE.MathUtils.clamp(Math.round(span / (office ? 77 : 91)), 3, MAX_BAYS)
    return uv(i * TILE_W + 2, (n - 2) * TILE_H - 2 - floors * CELL, n * CELL, floors * CELL)
  }

  // 只画室外可见的五个面，用顶点色给同图集里的细部着色。
  function box(cx: number, cz: number, base: number, width: number, depth: number, height: number,
    color: string, facade = false, cap: UV = solid) {
    const l = cx - width / 2, r = cx + width / 2, a = cz - depth / 2, b = cz + depth / 2
    const y = base + height
    const { r: red, g: green, b: blue } = new THREE.Color(color)
    const rgb: [number, number, number] = [red, green, blue]
    const colors = [rgb, rgb, rgb, rgb]
    const front = facade ? wallUV(width) : solid, side = facade ? wallUV(depth) : solid
    for (const s of [-1, 1]) {
      const u = s > 0 ? b : a, v = s > 0 ? r : l
      m.quad([[l, base, u], [r, base, u], [r, y, u], [l, y, u]], [0, 0, s], front, 0, colors)
      m.quad([[v, base, a], [v, base, b], [v, y, b], [v, y, a]], [s, 0, 0], side, 0, colors)
    }
    m.quad([[l, y, a], [r, y, a], [r, y, b], [l, y, b]], [0, 1, 0], cap, 0, colors)
  }

  box(x, z, 0, w, d, top, '#ffffff', true, distant ? roofUV : solid)
  if (distant) return
  box(x, z, top, w + 12, d + 12, 12, '#ffffff', false, roofUV)
  // 沿街雨棚，住宅楼用错落阳台，办公楼配竖向构件和退台。
  if (office) {
    box(x, z, floorH - 6, w + 44, d + 44, 12, trim)
    for (const s of [-1, 1])
      box(x + s * w * 0.38, z, floorH, 12, d + 14, top - floorH, trim)
    if (floors >= 7 && random() < 0.6) {
      box(x, z, top + 12, w * 0.76, d * 0.75, 42, roof)
      box(x, z, top + 54, w * 0.78, d * 0.77, 10, '#ffffff', false, roofUV)
      if (random() < 0.4) box(x, z, top + 64, 8, 8, 112, '#6c7784')
      return
    }
  } else {
    const offset = (random() - 0.5) * w * 0.30
    for (const s of [-1, 1]) {
      box(x, z + s * (d / 2 + 13), floorH - 26, w * 0.90, 32, 19, awning)
      box(x, z + s * (d / 2 + 13), floorH - 7, w * 0.91, 33, 6, trim)
      if (i !== 0) {
        for (let f = 1; f < floors; f++)
          box(x + s * offset, z + s * (d / 2 + 9), f * floorH + 4, w * 0.48, 25, 15, trim)
      }
    }
  }
  // 住区楼顶保留更多共享露台，塔楼常见水箱和天线。位置、朝向和尺寸都由地块决定。
  const y = top + 12, sign = random() < 0.5 ? 1 : -1
  const sx = x + sign * w * 0.23, ox = x - sign * w * 0.21
  const sz = z + (random() - 0.5) * d * 0.44
  const use = random()
  if (use < (office ? 0.15 : 0.34)) {
    const side = random() < 0.5 ? 1 : -1
    const deckZ = z + side * d * 0.18
    box(x, deckZ, y, w * 0.74, d * 0.37, 6, '#b69272')
    // 矮灌丛、阶梯形花圃和两排木椅。
    box(x, z - side * d * 0.20, y, w * 0.75, d * 0.23, 12, '#aab778')
    for (const s of [-1, 1]) {
      const px = x + s * w * 0.24, pz = z - side * d * 0.21
      box(px, pz, y + 12, w * 0.18, d * 0.17, 26, '#517354')
      box(px + 4, pz, y + 38, w * 0.12, d * 0.12, 13, '#82a666')
      box(x + s * w * 0.13, deckZ, y + 6, 20, d * 0.23, 16, '#e5c58c')
    }
    box(x, deckZ, y + 6, w * 0.09, d * 0.22, 26, '#f4dfb8')
    return
  }

  // 楼梯间和检修设施。
  const stairW = w * (0.18 + random() * 0.16), stairD = d * (0.22 + random() * 0.14)
  box(sx, sz, y, stairW, stairD, 48, trim)
  box(sx, sz, y + 48, stairW + 8, stairD + 8, 8, roof)
  if (use < 0.53) {
    const side = Math.min(w, d) * 0.25
    const tankZ = z + d * (random() - 0.5) * 0.31
    box(ox, tankZ, y, side * 0.69, side * 0.69, 25, '#53616a')
    box(ox, tankZ, y + 25, side, side, 52, '#9eaba8')
    box(ox, tankZ, y + 77, side + 6, side + 6, 6, '#dae0ce')
    box(ox, tankZ, y + 83, side * 0.31, side * 0.31, 7, '#74858a')
    box(sx, sz, y + 56, 7, 7, 76, '#55626c')
    box(sx, sz, y + 115, 62, 7, 6, '#bcc3bd')
  } else if (use < 0.76) {
    const rows = random() < 0.5 ? 2 : 4
    const length = w * (0.24 + random() * 0.10)
    for (let k = 0; k < rows; k++) {
      const pz = z + d * (k - (rows - 1) / 2) * 0.16
      box(ox, pz, y, length, d * 0.13, 9, '#456783')
    }
  } else {
    const units = 1 + Math.floor(random() * 3)
    for (let k = 0; k < units; k++) {
      const pz = z + (k - (units - 1) / 2) * 55
      box(ox, pz, y, 50, 42, 26, '#b7b9b2')
      box(ox, pz, y + 26, 30, 23, 4, '#48565d')
    }
  }
}

/** 按方位合批，近景时视锥外的街区整批跳过。全城共用一对昼夜贴图。 */
export function cityBuildings(lots: CityLot[], outskirts: CityLot[][]) {
  const group = new THREE.Group()
  if (!lots.length) return { group, setNight(_amount: number) {} }
  const material = streetMaterial()
  const batches = new Map<number, Mesher>()
  const centerX = lots.reduce((sum, lot) => sum + lot.x, 0) / lots.length
  const centerZ = lots.reduce((sum, lot) => sum + lot.z, 0) / lots.length
  for (const lot of lots) {
    const k = (lot.x < centerX ? 0 : 1) + (lot.z < centerZ ? 0 : 2)
    const batch = batches.get(k) ?? new Mesher()
    building(batch, lot)
    batches.set(k, batch)
  }
  for (const batch of batches.values()) {
    const mesh = new THREE.Mesh(batch.build(), material)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  }
  // Only the widest views need these four distant strips, ten triangles per building.
  for (const strip of outskirts) {
    const batch = new Mesher()
    for (const lot of strip) building(batch, lot, true)
    group.add(new THREE.Mesh(batch.build(), material))
  }
  return { group, setNight(amount: number) { material.emissiveIntensity = 0.72 * amount } }
}
