import * as THREE from 'three'
import { rng } from '../pixel/noise'
import { Mesher } from './mesher'
import { REFLECTION_SKIP } from './reflection'

export interface StreetProp {
  x: number
  z: number
  /** 车辆的前进方向，或候车亭开口、挑臂朝向的车道。 */
  heading: 'north' | 'south' | 'east' | 'west'
  kind: 'car' | 'taxi' | 'bus' | 'stop' | 'lamp' | 'signal'
  seed: number
}

type Point = [number, number, number]
const heading: Record<StreetProp['heading'], [number, number]> = {
  north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0],
}
const cars = ['#efebdb', '#bd5b45', '#efebdb', '#648c9a', '#8eae9e', '#495a6c', '#a2b0ba', '#c59b74']
const glass = '#405666'
const metal = '#4e6166'
const trim = '#eef0df'
const transit = '#328f85'
const light = '#ffe9ac'
const tail = '#c74c3e'
const uv: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]]

// 用平滑衰减的遮罩近似地面照明。灯池和车灯共用一个批次，不为每盏灯增加实时光源。
function lightMask() {
  const size = 64
  const pixels = new Uint8Array(size * size * 4).fill(255)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1
    const fade = Math.max(0, 1 - dx * dx - dy * dy)
    pixels[(y * size + x) * 4 + 3] = Math.round(255 * fade ** 3)
  }
  const map = new THREE.DataTexture(pixels, size, size)
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

// 道具局部坐标的 +Z 指向车头。直接把变换后的面写入批次，避免为轮胎、立柱等各建一个 Mesh。
function draw(m: Mesher, pools: Mesher, item: StreetProp) {
  const [dx, dz] = heading[item.heading]
  const point = (x: number, y: number, z: number): Point =>
    [item.x + x * dz + z * dx, 2 + y, item.z - x * dx + z * dz]

  function pool(x: number, z: number, radius: number, reach: number, color: Point, spread = radius) {
    pools.quad([
      point(x - radius, 1, z - reach), point(x + radius, 1, z - reach),
      point(x + spread, 1, z + reach), point(x - spread, 1, z + reach),
    ], [0, 1, 0], uv, 0, [color, color, color, color])
  }

  // 厚度为零时只绘制两面标记。风挡玻璃用上小下大的台体。
  function box(x: number, base: number, z: number, w: number, h: number, d: number, color: string,
    inset = 0, endInset = 0) {
    const lit = color === light ? 1 : color === tail ? 2 : 0
    const { r, g, b } = new THREE.Color(color)
    const rgb: Point = [r, g, b]
    const colors = [rgb, rgb, rgb, rgb]
    const face = (points: Point[], nx: number, ny: number, nz: number) => {
      const scale = Math.hypot(nx, ny, nz)
      m.quad(points, [(nx * dz + nz * dx) / scale, ny / scale, (nz * dz - nx * dx) / scale], uv, lit, colors)
    }
    const a = w / 2, c = d / 2, u = a - inset, v = c - endInset
    const top = base + h
    for (const s of [-1, 1]) {
      if (w && h) face([
        point(x - a, base, z + s * c), point(x + a, base, z + s * c),
        point(x + u, top, z + s * v), point(x - u, top, z + s * v),
      ], 0, endInset, s * h)
      if (d && h) face([
        point(x + s * a, base, z - c), point(x + s * a, base, z + c),
        point(x + s * u, top, z + v), point(x + s * u, top, z - v),
      ], s * h, inset, 0)
    }
    if (w && d) {
      face([point(x - u, top, z - v), point(x + u, top, z - v),
        point(x + u, top, z + v), point(x - u, top, z + v)], 0, 1, 0)
      if (lit) face([point(x - a, base, z - c), point(x + a, base, z - c),
        point(x + a, base, z + c), point(x - a, base, z + c)], 0, -1, 0)
    }
  }

  if (item.kind === 'signal') {
    const go = dz !== 0
    const arm = go ? 1 : -1
    box(0, 0, 0, 13, 18, 13, metal)
    box(0, 18, 0, 6, 118, 6, metal)
    box(arm * 51, 123, 0, 104, 5, 6, metal)
    box(arm * 78, 111, 4, 54, 22, 9, '#253740')
    box(arm * 78, 133, 8, 56, 3, 15, '#304e52')
    for (const i of [-1, 0, 1]) {
      const color = i < 0 && !go ? tail : i > 0 && go ? '#54fa9b' : '#465457'
      box(arm * 78 + i * 16, 116, 10, 11, 11, 5, color)
    }
    // A small blue panel faces pedestrians at the crossing.
    box(0, 65, 4, 24, 24, 4, '#32748b')
    box(0, 75, 7, 16, 4, 1, trim)
    return
  }

  if (item.kind === 'lamp') {
    box(0, 0, 0, 12, 20, 12, metal)
    box(0, 20, 0, 6, 106, 6, metal)
    box(0, 126, 18, 6, 5, 42, metal)
    box(0, 124, 44, 17, 9, 28, metal)
    box(0, 117, 44, 18, 7, 25, light)
    pool(0, 37, 208, 150, [0.235, 0.118, 0.029])
    return
  }

  if (item.kind === 'stop') {
    // 站台、盲道边线、玻璃挡板、候车凳和线路牌。
    box(0, 0, 0, 240, 4, 54, '#cac7b7')
    box(0, 4, 21, 234, 1, 5, '#e4bb60')
    box(0, 12, -21, 206, 64, 3, '#8faeb3')
    for (const x of [-104, -32, 32, 104]) box(x, 4, -21, 6, 82, 7, metal)
    for (const x of [-82, 10]) box(x, 4, -6, 8, 14, 15, metal)
    box(-36, 18, -6, 119, 6, 17, '#b97e53')
    box(-36, 26, -15, 119, 12, 5, '#ca9369')
    box(67, 20, -18, 51, 51, 5, trim)
    for (let k = 0; k < 4; k++)
      box(67, 29 + k * 10, -15, 40 - 4 * k, 4, 0, k === 3 ? '#d28a49' : transit)
    box(0, 80, 0, 238, 12, 54, transit)
    box(0, 92, 0, 240, 4, 54, '#a2c4c0')
    box(-34, 76, 20, 123, 4, 6, light)
    pool(-34, 47, 150, 85, [0.20, 0.144, 0.067])
    box(112, 4, 7, 5, 98, 5, metal)
    box(112, 94, 7, 28, 28, 7, transit)
    box(112, 103, 7, 18, 9, 8, trim)
    return
  }

  const bus = item.kind === 'bus', taxi = item.kind === 'taxi'
  const random = rng(item.seed)
  const paint = taxi ? '#ecb43c' : cars[Math.floor(random() * cars.length)]
  const w = bus ? 54 : 42 + Math.floor(random() * 4)
  const d = bus ? 220 : 96 + Math.floor(random() * 12)
  const half = w / 2
  if (bus) {
    box(0, 6, 0, w, 20, d, transit)
    box(0, 26, 0, w, 5, d, trim)
    box(0, 31, 0, w, 25, d, glass)
    for (let i = -3; i <= 3; i++) box(0, 31, i * 30, w + 2, 25, 4, transit)
    box(0, 56, 0, w, 6, d, trim)
    box(0, 62, -18, 34, 5, 57, '#c3c7c1')
    box(0, 49, d / 2 + 1, 28, 5, 0, light)
  } else {
    box(0, 5, 0, w, 16, d, paint)
    box(0, 21, -4, w - 3, 13, d * 0.64, glass, 3, 10)
    box(0, 34, -4, w - 8, 4, d * 0.64 - 18, paint)
    if (taxi) {
      box(0, 38, 0, 16, 5, 9, light)
      box(0, 15, 0, w + 1, 4, d - 12, '#275f60')
    }
  }
  for (const s of [-1, 1]) {
    const lampX = s * (half - 7)
    box(lampX, 13, d / 2 - 1, 12, 9, 8, light)
    box(lampX, 13, 1 - d / 2, 10, 9, 7, tail)
    pool(lampX, d / 2 + 49, 13, 80, [0.34, 0.26, 0.15], 46)
    pool(lampX, -d / 2 - 10, 27, 39, [0.21, 0.016, 0.008])
    const wheel = bus ? 21 : 15
    box(0, 0, s * d * 0.31, w + 2, wheel, wheel, '#303945')
    box(0, wheel * 0.25, s * d * 0.31, w + 3, wheel * 0.5, wheel * 0.5, '#99a1a1')
  }
}

export interface StreetLight {
  x: number; z: number; rx: number; rz: number
  color: Point
}

export function cityProps(items: StreetProp[], lights: StreetLight[]) {
  const group = new THREE.Group()
  const mesher = new Mesher(), pools = new Mesher()
  for (const item of items) draw(mesher, pools, item)
  for (const { x, z, rx, rz, color } of lights) {
    pools.quad([[x - rx, 3, z - rz], [x + rx, 3, z - rz], [x + rx, 3, z + rz], [x - rx, 3, z + rz]],
      [0, 1, 0], uv, 0, [color, color, color, color])
  }
  const body = new THREE.MeshLambertMaterial({ vertexColors: true })
  const lamps = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ffd38a', emissiveIntensity: 0 })
  const rear = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#ff3926', emissiveIntensity: 0 })
  const mesh = new THREE.Mesh(mesher.build(), [body, lamps, rear])
  mesh.castShadow = mesh.receiveShadow = true
  const glow = new THREE.Mesh(pools.build(), new THREE.MeshBasicMaterial({
    map: lightMask(), vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false,
  }))
  glow.layers.set(REFLECTION_SKIP)
  glow.visible = false
  group.add(mesh, glow)
  return {
    group,
    setNight(amount: number) {
      lamps.emissiveIntensity = 1.65 * amount
      rear.emissiveIntensity = 1.1 * amount
      glow.material.opacity = amount
      glow.visible = amount > 0
    },
  }
}
