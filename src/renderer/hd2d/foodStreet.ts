import type { DistrictBuilder } from './districtBuilder'

const wood = '#793f32'
const dark = '#432d2d'
const red = '#b83c26'
const leaf = '#3f7768'
const honey = '#df9e50'
const cream = '#ffedc3'
const jade = '#385457'
const tile = '#54716f'
const gold = '*#ffc857'
const paper = '*#ff4d25'
const sides = [-1, 1]

/** A wide brick lane remains open from the campus side to the southern crossing.
 * The two recessed courts next to the lane hold the tables and hawkers. */
function paving(c: CanvasRenderingContext2D) {
  c.save()
  c.fillStyle = '#9f8875'
  c.fillRect(-486, -522, 972, 1044)
  const stone = ['#d4b593', '#d9bf9c', '#cbaa8d', '#d4b593', '#e1c2a0']
  for (let row = 0; row < 58; row++) {
    for (let col = 0; col < 27; col++) {
      const x = -486 + col * 36, z = -522 + row * 18
      c.fillStyle = stone[(row * 17 + col * col + row * col) % stone.length]
      c.fillRect(x, z, 34, 16)
    }
  }
  for (const s of sides) {
    c.fillStyle = '#ab6650'
    c.fillRect(s * 78 - 12, -522, 24, 1044)
    c.fillStyle = '#ffdc99'
    c.fillRect(s * 78 - 3, -522, 6, 1044)
    c.fillStyle = '#8b6559'
    for (let z = -488; z <= 500; z += 48) c.fillRect(s * 78 - 7, z, 14, 12)
    c.fillStyle = '#5336314d'
    c.fillRect(s * 284 - 183, -480, 366, 250)
    c.fillRect(s * 366 - 90, -200, 180, 340)
    c.fillRect(s * 330 - 89, 218, 178, 96)
  }
  // Glazed flower medallions set into the lane, visible from overhead.
  for (const z of [-98, 240]) {
    c.save()
    c.translate(0, z)
    for (const [size, color] of [[120, '#965446'], [106, '#f5d29d'], [94, '#627669']] as const) {
      c.fillStyle = color
      c.beginPath()
      c.arc(0, 0, size / 2, 0, Math.PI * 2)
      c.fill()
    }
    c.fillStyle = '#f3c576'
    for (let n = 0; n < 8; n++) {
      c.rotate(Math.PI / 4)
      c.fillRect(-5, 15, 10, 22)
    }
    c.fillRect(-9, -9, 18, 18)
    c.restore()
  }
  c.restore()
}

function lantern(b: DistrictBuilder, x: number, z: number, top: number, big = false) {
  const r = big ? 15 : 10
  b.cylinder(x, z, top - 2.5 * r, r * 0.52, r * 0.52, 2.5 * r, dark, 8)
  b.cylinder(x, z, top - 2.2 * r, r, r * 0.68, 0.55 * r, paper, 8)
  b.cylinder(x, z, top - 1.65 * r, r, r, 0.8 * r, paper, 8)
  b.cylinder(x, z, top - 0.85 * r, r * 0.68, r, 0.55 * r, paper, 8)
  b.cylinder(x, z, top - 0.43 * r, r * 0.84, r * 0.84, 2, gold, 8)
  b.box(x, z, top - 3.12 * r, 4, 4, 0.62 * r, gold)
}

function festoon(b: DistrictBuilder, z: number, reach: number, height: number) {
  for (let i = -2; i <= 2; i++) b.pool(i * reach * 0.41, z, 145, 182, [0.21, 0.067, 0.018])
  for (const s of sides) {
    b.box(s * reach, z, 0, 19, 19, 20, jade)
    b.box(s * reach, z, 20, 8, 8, height - 14, wood)
    b.box(s * reach, z, height + 6, 13, 13, 6, honey)
  }
  const cable = (x: number) => height - 26 * (1 - (x / reach) ** 2)
  const gap = reach / 5
  for (let k = -5; k < 5; k++) {
    const x = k * gap
    b.beam(x, cable(x), z, x + gap, cable(x + gap), z, 2.8, dark)
    if (k === -5) continue
    if (k % 2 === 0) lantern(b, x, z, cable(x))
    else b.cylinder(x, z, cable(x) - 9, 5, 6, 9, gold, 8)
  }
}

/** Grey-green tiled roofs. Each pair of slopes meets at a raised spine. */
function roof(b: DistrictBuilder, x: number, z: number, y: number, w: number, d: number, royal = false) {
  const rise = d * (royal ? 0.32 : 0.22)
  const pitch = Math.atan2(rise, d / 2)
  const length = Math.hypot(rise, d / 2)
  for (const s of sides) {
    b.box(x, z + s * d / 4, y + rise / 2 - 6, w, length, 12, jade, 0, s * pitch)
    b.box(x, z + s * d / 2, y - 9, w, 9, 9, royal ? honey : wood)
    for (let i = -4; i <= 4; i++) {
      b.box(x + i * (w - 6) / 8, z + s * d / 4, y + rise / 2 + 4, 5, length, 6, tile, 0, s * pitch)
    }
    if (royal) {
      for (const edge of sides) {
        b.beam(x + edge * (w / 2 - 30), y + 3, z + s * d / 2,
          x + edge * (w / 2 + 10), y + 17, z + s * d / 2, 7, honey)
      }
    }
  }
  b.box(x, z, y + rise + 1, w + 4, 12, 12, tile)
  for (const s of sides) b.box(x + s * (w / 2 - 5), z, y + rise + 10, 10, 13, 9, royal ? honey : jade)
}

function gate(b: DistrictBuilder) {
  const z = -318
  for (const s of sides) {
    const x = s * 92
    b.box(x, z, 0, 30, 48, 12, '#796c67')
    b.box(x, z, 12, 23, 39, 15, '#b5a997')
    b.cylinder(x, z, 27, 9, 10, 135, red)
    for (const y of [27, 102, 136]) b.cylinder(x, z, y, 11, 11, 5, honey)
    for (let i = 0; i < 3; i++) b.box(x, z, 137 + i * 8, 32 + i * 12, 46 + i * 13, 8, i % 2 ? honey : red)
    b.beam(x, 111, z, s * 59, 144, z, 9, wood)
    lantern(b, s * 69, z + 24, 141, true)
  }
  b.box(0, z, 143, 231, 48, 23, red)
  b.box(0, z, 161, 237, 68, 8, leaf)
  b.box(0, z, 169, 214, 55, 16, wood)
  roof(b, 0, z, 174, 236, 86, true)
  b.box(0, z, 194, 148, 42, 31, red)
  roof(b, 0, z, 223, 183, 74, true)
  b.box(0, z + 45, 127, 164, 10, 51, honey)
  b.sign(0, z + 52, 152, 156, 44, '南门食集', '#81231c', '#ffdf86')
  b.box(0, z - 45, 127, 164, 10, 51, honey)
  b.sign(0, z - 52, 152, 156, 44, '南门食集', '#81231c', '#ffdf86', Math.PI)
}

function shop(b: DistrictBuilder, x: number, z: number, name: string, paint: string, upper: boolean) {
  const front = z + 90, h = upper ? 171 : 110
  b.box(x, z, 0, 154, 180, h, upper ? '#eac28b' : '#f2d5ac')
  b.box(x, z, 0, 156, 184, 13, '#806554')
  b.box(x, front, 11, 138, 6, 66, dark)
  b.box(x, front + 4, 14, 121, 4, 58, '*#f7b858')
  b.box(x, front + 7, 4, 36, 4, 68, '#503234')
  b.box(x, front + 10, 20, 30, 3, 42, '#a35536')
  for (const s of sides) {
    b.box(x + 69 * s, front + 3, 3, 9, 12, h - 3, wood)
    b.box(x + 42 * s, front + 10, 12, 45, 7, 18, wood)
    b.box(x + 42 * s, front + 10, 40, 45, 4, 4, wood)
    b.box(x + 42 * s, front + 11, 30, 4, 4, 32, wood)
    lantern(b, x + s * 66, front + 29, 58)
    if (upper) {
      b.box(x + s * 35, front + 2, 115, 51, 5, 42, wood)
      b.box(x + s * 35, front + 6, 120, 42, 3, 32, s > 0 ? '*#ffce8c' : '#446268')
      b.box(x + s * 35, front + 8, 120, 4, 3, 32, wood)
      b.box(x + s * 35, front + 8, 137, 42, 3, 4, wood)
    }
  }
  if (upper) {
    b.box(x, front + 12, 105, 152, 34, 6, dark)
    b.box(x, front + 27, 128, 153, 6, 6, red)
    for (let i = -5; i <= 5; i++) b.box(x + i * 14, front + 27, 111, 4, 4, 17, wood)
  }
  b.box(x, front + 6, 72, 158, 16, 34, wood)
  b.sign(x, front + 17, 90, 148, 31, name, paint, cream)
  b.pool(x, front + 45, 142, 130)
  for (let i = -4; i <= 4; i++) {
    const fabric = i % 2 ? cream : paint
    b.box(x + 17 * i, front + 22, 63, 17, 31, 6, fabric, 0, 0.31)
    b.box(x + 17 * i, front + 36, 54, 17, 5, 8, fabric)
  }
  roof(b, x, z, h - 2, 174, 215)
  // Stepped gables and upstairs windows visible from the campus-facing street.
  for (let i = 0; i < 4; i++) b.box(x, z, h + i * 9, 152, 156 - i * 40, 9, wood)
  const back = z - 90
  b.box(x, back - 2, 0, 34, 6, 61, wood)
  b.box(x, back - 5, 60, 48, 15, 7, jade)
  for (const s of sides) {
    b.box(x + 69 * s, back - 3, 3, 9, 12, h - 3, wood)
    for (const y of upper ? [28, 112] : [28]) {
      const px = x + s * 41
      b.box(px, back - 2, y, 38, 6, 46, wood)
      b.box(px, back - 6, y + 5, 30, 4, 36, y > 100 && s < 0 ? '*#e9b56a' : '#476167')
      b.box(px, back - 9, y + 5, 4, 4, 36, wood)
      b.box(px, back - 9, y + 20, 30, 4, 4, wood)
    }
  }
  if (!upper) {
    const facing = -Math.sign(x)
    b.box(x + facing * 81, z, 75, 10, 136, 27, wood)
    b.sign(x + facing * 88, z, 88, 129, 23, name, paint, cream, facing * Math.PI / 2)
  }
  // Side windows also face the footpath between the wings.
  for (const s of sides) for (const offset of [-42, 36]) {
    const side = x + s * 78
    b.box(side, z + offset, 26, 4, 56, 42, wood)
    b.box(side + s * 3, z + offset, 29, 3, 48, 35, '*#f4bd68')
    b.box(side + s * 5, z + offset, 29, 3, 4, 35, wood)
    b.box(side + s * 5, z + offset, 46, 3, 48, 4, wood)
    b.box(side + s * 6, z + offset, 68, 16, 64, 6, paint)
  }
}

function cart(b: DistrictBuilder, x: number, z: number, paint: string, name: string, steamers: boolean) {
  for (const s of sides) {
    b.box(x + s * 46, z, 0, 16, 57, 16, dark)
    b.box(x + s * 46, z, 5, 8, 60, 8, '#bbb8a7')
    for (const edge of sides) b.box(x + 59 * s, z + edge * 25, 38, 5, 5, 50, wood)
  }
  b.box(x, z, 12, 122, 53, 24, paint)
  b.box(x, z, 36, 132, 61, 5, honey)
  b.box(x, z, 41, 132, 61, 2, '#ebcc9a')
  b.box(x, z, 82, 140, 73, 7, paint)
  b.box(x, z, 89, 121, 56, 6, cream)
  b.box(x, z, 95, 110, 44, 6, paint)
  b.box(x, z + 22, 88, 110, 7, 26, wood)
  b.sign(x, z + 28, 101, 106, 23, name, paint, cream)
  b.pool(x, z + 32, 133, 97)
  for (let i = -4; i <= 4; i++) b.box(x + 15 * i, z + 35, 72, 14, 4, 11, i % 2 ? cream : paint)
  if (steamers) {
    for (let i = 0; i < 3; i++) {
      const px = x + (i - 1) * 35
      for (let k = 0; k <= i; k++) {
        b.cylinder(px, z, 43 + k * 8, 16, 15, 8, '#c28244')
        b.cylinder(px, z, 49 + k * 8, 16.5, 16.5, 2, '#ffd490')
      }
      for (let j = -1; j <= 1; j++) b.cylinder(px + j * 9, z + (j ? -4 : 5), 51 + i * 8, 3, 7, 6, cream, 8)
    }
  } else {
    b.box(x, z, 43, 84, 39, 8, dark)
    for (let i = -3; i <= 3; i++) {
      b.box(x + i * 11, z + 6, 51, 3, 47, 3, honey)
      b.box(x + i * 11, z - 2, 53, 9, 22, 7, i % 2 ? '#ec7f35' : '#ba5435')
    }
  }
}

function dining(b: DistrictBuilder, x: number, z: number, canopy?: string) {
  for (const s of sides) {
    b.box(x + s * 44, z, 0, 18, 52, 15, wood)
    b.box(x + s * 44, z, 15, 21, 60, 4, '#d79054')
  }
  b.box(x, z, 0, 22, 42, 26, wood)
  b.box(x, z, 26, 51, 68, 5, '#ecb574')
  for (const s of sides) {
    b.cylinder(x + s * 10, z + s * 10, 31, 8, 5, 6, cream, 8)
    b.cylinder(x + s * 10, z + s * 10, 37, 6, 6, 1, '#c65a2c', 8)
  }
  if (!canopy) return
  b.cylinder(x, z, 31, 3, 3, 49, wood, 6)
  b.cylinder(x, z, 75, 66, 66, 6, canopy, 8)
  b.cylinder(x, z, 81, 48, 66, 8, cream, 8)
  b.cylinder(x, z, 89, 6, 48, 19, canopy, 8)
  b.cylinder(x, z, 108, 4, 6, 6, honey, 8)
}

function planter(b: DistrictBuilder, x: number, z: number) {
  b.box(x, z, 0, 112, 44, 15, wood)
  b.box(x, z, 15, 118, 48, 5, '#c1814e')
  for (let i = -3; i <= 3; i++) {
    const h = 18 + (i % 2 ? 4 : 0)
    b.box(x + i * 15, z, 20, 18, 36, h, i % 2 ? '#65844c' : '#456b49')
    b.box(x + i * 15, z + (i % 2 ? 7 : -6), 20 + h, 8, 8, 6, i % 2 ? '#fc9670' : '#ffce53')
  }
}

export function foodStreet(b: DistrictBuilder) {
  paving(b.ground)
  gate(b)
  // Narrow two-storey shophouses at the northern end, low kitchens and mobile
  // stalls at the southern end so the camera can see down the whole arcade.
  const curry = '#ce712c', blue = '#315e78', berry = '#ad3852'
  shop(b, -390, -399, '陶记烧腊', red, true)
  shop(b, -211, -399, '老街面馆', blue, true)
  shop(b, 211, -399, '桂花糖水', berry, true)
  shop(b, 390, -399, '青禾茶铺', leaf, true)
  shop(b, -380, -109, '巷口烧烤', '#ae3224', false)
  shop(b, 380, -109, '小满煎饼', curry, false)
  for (const s of sides) {
    const west = s < 0
    dining(b, s * 162, -146, west ? curry : leaf)
    dining(b, s * 165, -8)
    dining(b, s * 346, 108)
    dining(b, s * 167, 348, west ? leaf : red)
    cart(b, s * 174, 154, west ? leaf : red, west ? '生煎包' : '炸串', west)
    cart(b, s * 338, 250, west ? curry : blue, west ? '烤年糕' : '小笼包', !west)
    planter(b, s * 342, 451)
    planter(b, s * 406, -225)
    b.tree(s * 429, 392)
    b.tree(s * 447, 158)
    b.tree(s * 274, -200)
  }
  festoon(b, -58, 260, 163)
  festoon(b, 253, 241, 160)
  festoon(b, 464, 228, 147)
}
