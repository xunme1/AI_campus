import type { DistrictBuilder, Finish } from './districtBuilder'
import { rng } from '../pixel/noise'

const ivory = '#fff0cc', stone = '#ded7bd', iron = '#304858', bronze = '#bf8650'
const amber = '*#ffda8e', sky = '*#b2e4ec'

/** Plaza floor inlays are part of the street texture. Furniture and canopies
 * have real elevation, so they keep their silhouettes at street level. */
function paving(b: DistrictBuilder, width: number, cool = false) {
  const c = b.ground
  c.fillStyle = cool ? '#92a6a9' : '#c69577'
  c.fillRect(-width / 2, -522, width, 1044)
  const random = rng(937)
  for (let x = -width / 2 + 12; x < width / 2 - 12; x += 54) {
    for (let z = -510; z < 510; z += 54) {
      const accent = random() < 0.14
      c.fillStyle = cool ? accent ? '#c5c9c0' : '#b0bdb9' : accent ? '#dfbb94' : '#efd2a9'
      c.fillRect(x, z, 51, 51)
    }
  }
}

function planter(b: DistrictBuilder, x: number, z: number, width: number, depth: number, trees = false) {
  b.box(x, z, 0, width, depth, 16, '#967d67')
  b.box(x, z, 16, width + 5, depth + 5, 6, stone)
  b.box(x, z, 22, width - 14, depth - 14, 15, '#527854')
  const count = Math.max(2, Math.floor(width / 42))
  for (let i = 0; i < count; i++) {
    const px = x - width / 2 + (i + 0.5) * width / count
    b.box(px, z, 37, width / count - 6, depth - 22, i % 2 ? 11 : 5, i % 3 ? '#83a656' : '#aebb5e')
    if (trees && i % 4 === 1) b.tree(px, z)
  }
  for (const dx of [-1,1]) b.box(x + dx * width * 0.29, z + depth / 2 + 16, 0, 9, 26, 17, iron)
  for (let i = 0; i < 3; i++) b.box(x, z + depth / 2 + 6 + i * 10, 17, width * 0.8, 8, 4, '#aa6240')
}

function plazaLamp(b: DistrictBuilder, x: number, z: number) {
  b.box(x, z, 0, 13, 13, 12, iron)
  b.box(x, z, 12, 6, 6, 76, iron)
  b.box(x, z, 88, 21, 21, 5, bronze)
  b.box(x, z, 93, 16, 16, 25, amber)
  b.box(x, z, 118, 24, 24, 5, iron)
  b.pool(x, z, 151)
}

function shop(b: DistrictBuilder, x: number, z: number, width: number,
    name: string, color: string, stripe: string, y = 0) {
  const pane = width / 6
  b.box(x, z - 4, y, width, 12, 112, bronze)
  for (let i = 0; i < 6; i++) {
    const cx = x + (i - 2.5) * pane
    const door = i === 2 || i === 3
    b.box(cx, z + 4, y + (door ? 2 : 12), pane - 4, 6, door ? 73 : 63, door ? '#395163' : '#688791')
    b.box(cx, z + 8, y + 56, pane - 5, 2, 13, door ? '#789396' : '*#ffd8a0')
    if (door) b.box(x + (i === 2 ? -5 : 5), z + 9, y + 22, 3, 5, 22, ivory)
    else {
      b.box(cx, z + 11, y + 12, pane, 12, 5, ivory)
      b.box(cx, z + 11, y + 17, pane * 0.6, 9, i % 2 ? 14 : 8, stripe)
    }
  }
  for (let i = 0; i < 9; i++) {
    const ox = x + (i - 4) * width / 9
    const fabric = i % 2 === 0 ? color : stripe
    b.box(ox, z + 23, y + 72, width / 9, 48, 6, fabric, 0, 0.26)
    b.box(ox, z + 46, y + 58, width / 9, 5, 12, fabric)
  }
  b.box(x, z + 6, y + 80, width - 4, 12, 32, color)
  b.sign(x, z + 14, y + 96, width - 9, 31, name, color, '#fff6cc')
  b.pool(x, z + 51, 154, 118)
}

function metro(b: DistrictBuilder, x: number, z: number) {
  b.box(x, z, 0, 164, 212, 4, '#243946')
  for (let i = 0; i < 9; i++) {
    const tone = 52 + i * 12
    b.box(x, z + i * 12 + 2, 4, 155, 7, 1, 'rgb(' + tone + ',' + tone + ',' + tone + ')')
  }
  for (const dx of [-80, 80]) {
    b.box(x + dx, z, 0, 12, 212, 36, '#598790')
    b.box(x + dx, z, 36, 14, 214, 4, iron)
    for (const dz of [-94, -12, 76]) b.box(x + dx, z + dz, 36, 7, 7, 53, iron)
  }
  b.box(x, z - 100, 4, 153, 9, 80, iron)
  b.box(x, z, 86, 190, 211, 7, '#2e5c6a')
  for (let i = -2; i <= 2; i++) b.box(x, z + i * 40, 93, 175, 35, 4, '#87bac3')
  b.sign(x, z + 108, 82, 189, 30, 'M   镜湖大学站  B', '#176458', '#fff7dc')
  b.pool(x, z + 114, 160, 92, [0.12, 0.20, 0.19])
  b.box(x + 112, z + 83, 0, 8, 8, 92, iron)
  b.box(x + 112, z + 83, 78, 46, 15, 46, '#14624f')
  b.sign(x + 112, z + 92, 101, 44, 44, 'M', '#14624f', '#fff7dc')
}

export function commercialPlaza(b: DistrictBuilder) {
  paving(b, 1116)
  const red = '#af4738', jade = '#17655e'
  // Terraced retail podium with a glass arcade and a rooftop cinema.
  b.box(0, -273, 0, 1040, 454, 235, '#d5a279')
  b.box(0, -268, 112, 1058, 480, 10, ivory)
  b.box(0, -268, 232, 1056, 474, 11, ivory)
  b.box(0, -270, 243, 1036, 453, 6, '#a6957d')
  const shops = [
    ['花 信 花 店', '#a75462', '#ffe1a6'], ['纸间书局', jade, '#daebca'],
    ['相机行', '#3c566a', '#f5d491'], ['百味超市', red, '#ffdda1'],
  ]
  for (const side of [-1, 1]) {
    for (let j = 0; j < 2; j++) {
      const [name, color, stripe] = shops[(side > 0 ? 2 : 0) + j]
      shop(b, side * (235 + j * 190), -44, 186, name, color, stripe)
    }
    for (let i = 0; i < 8; i++) {
      const x = side * (163 + i * 47)
      b.box(x, -41, 127, 43, 12, 87, i % 3 === 0 ? '#709098' : '#466773')
      b.box(x, -31, 127, 6, 18, 83, '#cc8c50')
      b.box(x, -31, 196, 44, 9, 7, amber)
      b.box(side * 522, -469 + 55 * i, 25, 8, 47, 175, '#53828d')
      b.box(side * 529, -469 + 55 * i, 32, 4, 40, 8, amber)
    }
    b.box(side * 328, -25, 204, 380, 44, 20, '#bb6446')
    b.box(side * 328, -3, 213, 380, 5, 5, amber)
    b.box(side * 322, -39, 127, 380, 44, 18, '#709253')
    // Rooftop garden and a set of skylights.
    for (let k = 0; k < 3; k++) {
      const px = side * (164 + k * 119)
      b.box(px, -112, 249, 105, 84, 10, '#6b5c51')
      b.box(px, -112, 259, 95, 74, 6, '#92b8c1')
      b.box(px, -112, 265, 6, 74, 4, ivory)
      b.box(px, -112, 265, 95, 6, 4, ivory)
    }
  }
  // Curved entry atrium with a projecting circular marquee.
  b.cylinder(0, -48, 0, 139, 139, 266, '#46677a', 24)
  for (let i = -6; i <= 6; i++) {
    const a = i * Math.PI / 12
    b.box(139 * Math.sin(a), -48 + 139 * Math.cos(a), 0, 6, 7, 248, ivory, a)
  }
  for (const y of [94, 180, 252]) {
    b.cylinder(0, -48, y, 154, 154, 12, jade, 24)
    b.cylinder(0, -48, y + 12, 155, 155, 4, amber, 24)
  }
  b.cylinder(0, -48, 268, 79, 144, 33, '#80adb3', 24)
  b.cylinder(0, -48, 301, 81, 84, 6, ivory, 24)
  b.box(0, 103, 194, 237, 18, 64, '#154d50')
  b.sign(0, 114, 226, 231, 58, '镜 湖 里', '#154d50', '#ffdd88')
  b.box(0, 107, 78, 178, 76, 11, bronze)
  for (const x of [-72, 72]) b.box(x, 133, 0, 7, 7, 78, bronze)
  b.box(-249, -340, 249, 471, 267, 136, '#943c38')
  b.box(-249, -340, 385, 483, 276, 11, '#df8457')
  b.box(-249, -340, 396, 450, 248, 6, '#765759')
  b.sign(-249, -204, 317, 394, 87, '★  星幕影城  ★', '#8c302e', '#ffde93')
  for (const h of [260, 369]) for (let i = -10; i <= 10; i++) b.box(-249 + i * 21, -204, h, 8, 6, 8, amber)
  for (let i = 0; i < 4; i++) {
    const x = 65 + 115 * i
    b.box(x, -336, 249, 110, 244, 20, '#b3825e')
    b.box(x, -336, 269, 100, 236, 22, '#5d835d')
    for (const z of [-411, -328, -249]) b.box(x, z, 291, 85, 65, i % 2 ? 29 : 15, '#95b559')
  }
  // Fountain court, metro entrance and a separate bakery with striped terrace.
  const c = b.ground
  for (const [r, color] of [[180, '#b36750'], [166, '#ffdeaa'], [145, '#bb8d65']] as const) {
    c.fillStyle = color
    c.beginPath()
    c.arc(0, 310, r, 0, 2 * Math.PI)
    c.fill()
  }
  b.cylinder(0, 310, 0, 116, 124, 16, stone, 24)
  b.cylinder(0, 310, 16, 98, 98, 7, '#55b5b8', 24)
  for (const [r, h] of [[57, 49], [35, 90]]) {
    b.cylinder(0, 310, h - 37, 9, 17, 37, ivory)
    b.cylinder(0, 310, h, r, r / 2, 16, stone)
    b.cylinder(0, 310, h + 16, r - 5, r, 5, '#86d8d3')
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4
      b.beam(r * Math.cos(a), h + 17, 310 + r * Math.sin(a), 1.48 * r * Math.cos(a), h - 28,
        310 + 1.48 * r * Math.sin(a), 4, '#b9e9e2')
    }
  }
  b.cylinder(0, 310, 110, 5, 9, 32, sky)
  b.pool(0, 310, 270, 270, [0.08, 0.31, 0.32])
  b.pool(0, 129, 209, 126)
  for (const side of [-1,1]) {
    planter(b, side * 340, 83, 260, 58, true)
    planter(b, side * 342, 433, 268, 62)
    for (const z of [178, 404]) plazaLamp(b, side * 195, z)
  }
  metro(b, -375, 266)
  b.box(365, 227, 0, 204, 131, 114, '#945534')
  b.box(365, 227, 114, 219, 148, 9, red)
  b.box(365, 227, 123, 189, 118, 7, '#e5a25e')
  shop(b, 365, 293, 204, '麦 香 烘 焙', '#b85932', '#ffe4ac')
  for (const x of [-505, 505]) for (const z of [95, 354]) b.tree(x, z)
}

/** Two terraced glass towers on a shared lobby. Narrow strips of bronze
 * trace the setbacks and ridged fins wrap around each corner. */
function tower(b: DistrictBuilder, x: number, z: number, east: boolean) {
  const random = rng(east ? 813 : 162)
  const frame = east ? '#a0c2c5' : '#efd5a3'
  const palette = east ? ['#5a8d91','#588188','#7caca8','#4b7782'] : ['#4b7189','#61879d','#85aab7','#47657a']
  const levels = east ? [6, 2] : [8, 3, 2]
  let base = 152
  const floor = 86
  levels.forEach((n, i) => {
    const width = 353 - i * 48, depth = 384 - 64 * i
    b.box(x, z, base, width, depth, n * floor, iron)
    for (const side of [-1,1]) {
      for (const horizontal of [false, true]) {
        const span = horizontal ? width : depth
        const offset = side * ((horizontal ? depth : width) / 2 + 2)
        function strip(at: number, y: number, w: number, d: number, h: number, color: Finish) {
          b.box(x + (horizontal ? at : offset), z + (horizontal ? offset : at), y,
            horizontal ? w : d, horizontal ? d : w, h, color)
        }
        const bays = 7 - i, bay = (span - 26) / bays
        for (let j = 0; j < bays; j++) {
          const u = (j - (bays - 1) / 2) * bay
          for (let f = 0; f < n; f++) {
            const y = base + floor * f + 8
            const panes = random() < 0.21
              ? { daytime: east ? '#91bdb5' : '#a2c5d0', night: random() > 0.35 ? '#ffde9b' : sky }
              : palette[Math.floor((j + f * 0.42 + random() * 1.7) % palette.length)]
            strip(u, y, bay - 3, 6, floor - 14, panes)
          }
          strip(u, base, 4, 12, floor * n, east ? '#486970' : '#7699ae')
        }
        for (let f = 0; f < n; f++) strip(0, base + f * floor + 57, span - 6, 11, 6, '#375264')
        for (const end of [-1, 1]) {
          strip(end * (span / 2 - 6), base, 13, 21, floor * n + 32, frame)
          strip(end * (span / 2 - 19), base, 4, 15, floor * n, east ? sky : amber)
        }
      }
    }
    base += n * floor
    b.box(x, z, base, width + 13, depth + 13, 14, frame)
    b.box(x, z, base + 14, width + 6, depth + 6, 6, east ? sky : amber)
    b.box(x, z, base + 20, width - 12, depth - 12, 10, '#4f6b77')
    base += 30
  })
  if (east) {
    // Service deck with two banks of cooling fans.
    for (const dx of [-68, 68]) for (const dz of [-65, 65]) {
      b.box(x + dx, z + dz, base, 106, 111, 39, '#8f9f9e')
      b.cylinder(x + dx, z + dz, base + 39, 42, 42, 6, iron)
      for (let i = 0; i < 3; i++) b.box(x + dx, z + dz, base + 45, 69, 11, 5, stone, i * Math.PI / 3)
    }
  } else {
    b.box(x, z, base, 169, 141, 70, '#537b88')
    for (let i = -3; i <= 3; i++) b.box(x + 26 * i, z, base, 10, 155, 73, bronze)
    b.box(x, z, base + 70, 174, 155, 14, frame)
    b.cylinder(x, z, base + 84, 14, 62, 87, stone, 8)
    b.cylinder(x, z, base + 171, 3, 8, 118, '#60757c', 8)
    b.box(x, z, base + 289, 10, 12, 10, '*#ff594e')
  }
}

export function officeCampus(b: DistrictBuilder) {
  paving(b, 972, true)
  const slate = '#294957'
  const c = b.ground
  for (const s of [-1, 1]) {
    c.fillStyle = '#6e8788'
    c.fillRect(s * 152 - 9, 88, 18, 434)
    c.fillRect(s * 367 - 91, 36, 182, 440)
    for (let i = 0; i < 12; i++) {
      c.fillStyle = '#9ba8a6'
      c.fillRect(s * 367 - 84, 48 + i * 35, 169, 29)
    }
    for (let i = 0; i < 3; i++) planter(b, s * 360, 97 + i * 141, 158, 59, true)
    for (const z of [135, 353]) plazaLamp(b, s * 209, z)
  }
  for (let i = 0; i < 4; i++) b.box(0, -170, 6 * i, 942 - i * 27, 659 - i * 28, 6, stone)
  b.box(0, -217, 24, 891, 518, 106, slate)
  for (let i = -9; i <= 9; i++) {
    b.box(i * 46, 47, 25, 41, 14, 100, Math.abs(i) < 2 ? '#789198' : '#497281')
    b.box(i * 46, 55, 110, 42, 4, 9, amber)
    b.box(i * 46 + 23, 55, 24, 6, 7, 106, bronze)
  }
  for (const s of [-1,1]) {
    b.box(s * 93, 103, 24, 11, 14, 83, bronze)
    for (let i = 0; i < 4; i++) b.box(s * (145 + i * 93), 68, 24, 22, 28, 108, ivory)
  }
  b.box(0, -198, 130, 925, 567, 16, ivory)
  b.box(0, -198, 146, 906, 558, 6, '#71878b')
  b.box(0, 90, 107, 239, 84, 21, bronze)
  b.box(0, 128, 110, 239, 12, 6, amber)
  tower(b, -223, -241, false)
  tower(b, 223, -139, true)
  b.box(0, 77, 136, 280, 27, 69, slate)
  b.sign(0, 93, 170, 268, 62, '云 帆 中 心', slate, '#ffdc90')
  b.pool(0, 165, 208, 162)
  b.pool(-209, 260, 188, 188, [0.19, 0.24, 0.26])
  // Copper sails on the reflecting pool. The south approach stays open to the lobby.
  b.cylinder(-209, 260, 0, 98, 107, 14, slate, 20)
  b.cylinder(-209, 260, 14, 88, 88, 6, '#58a4a5', 20)
  b.cylinder(-209, 260, 20, 45, 53, 23, ivory, 12)
  for (let i = -2; i <= 2; i++) {
    const x = -209 + i * 13, z = 260 + i * 9
    b.beam(x, 43, z, x - 37, 92, z, 13, bronze)
    b.beam(x - 37, 92, z, x + 40, 174 - 21 * i, z - 14, 13, '#f2b154')
  }
  for (const z of [210, 281, 352, 423]) {
    b.box(93, z, 0, 17, 17, 27, iron)
    b.box(93, z, 27, 15, 15, 8, amber)
  }
  b.box(319, 470, 0, 244, 31, 66, slate)
  b.sign(319, 488, 36, 230, 44, 'YUNFAN   ·   A / B', slate, ivory)
}
