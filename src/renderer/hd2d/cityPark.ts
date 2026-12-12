import { rng } from '../pixel/noise'
import type { DistrictBuilder } from './districtBuilder'

const stone = '#d6cfb6', wood = '#814733', red = '#bb4936', gold = '#e9ab57', tile = '#314f56'
const tau = Math.PI * 2

// The lake and the paths share one ground texture. The bridge meets the two
// straight approaches at either end, with a clear sightline to the pavilion.
function garden(c: CanvasRenderingContext2D) {
  const random = rng(1724)
  c.save()
  c.beginPath()
  c.roundRect(-522, -672, 1044, 1344, 42)
  c.clip()
  c.fillStyle = '#8eb95f'
  c.fillRect(-522, -672, 1044, 1344)
  const oval = (x: number, z: number, w: number, d: number, color: string) => {
    c.fillStyle = color
    c.beginPath()
    c.ellipse(x, z, w, d, 0, 0, tau)
    c.fill()
  }
  for (let i = 0; i < 110; i++)
    oval(random() * 1044 - 522, random() * 1344 - 672, 90, 65, i % 2 ? '#668e542f' : '#d9ed7545')
  for (let i = 0; i < 1600; i++) {
    c.fillStyle = i % 3 ? '#608a4b75' : '#d4e58199'
    c.fillRect(random() * 1044 - 522, random() * 1344 - 672, 9, 6)
  }

  // Sand-coloured jogging loop, with branches onto the south and east pavements.
  const paths = new Path2D()
  paths.moveTo(-346, -48)
  paths.bezierCurveTo(-372, -252, -293, -375, -152, -390)
  paths.bezierCurveTo(90, -434, 331, -527, 354, -48)
  paths.bezierCurveTo(360, 84, 240, 224, 45, 271)
  paths.bezierCurveTo(-117, 310, -368, 164, -346, -48)
  paths.closePath()
  paths.moveTo(354, -48)
  paths.bezierCurveTo(432, -48, 420, 0, 530, 0)
  paths.moveTo(-346, -48)
  paths.lineTo(354, -48)
  paths.moveTo(0, 686)
  paths.bezierCurveTo(0, 484, 122, 465, 45, 271)
  paths.moveTo(-246, 166)
  paths.bezierCurveTo(-340, 315, -158, 470, 42, 483)
  paths.moveTo(254, 143)
  paths.bezierCurveTo(446, 195, 464, 496, 228, 536)
  paths.lineTo(24, 536)
  for (const [width, color] of [[85, '#66844e'], [76, '#f0dfaf'], [62, '#d5b68b']] as const) {
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke(paths)
  }
  c.lineWidth = 5
  c.strokeStyle = '#f6dca3'
  c.setLineDash([14, 19])
  c.stroke(paths)
  c.setLineDash([])
  oval(-275, 392, 170, 139, '#ede0af')
  oval(-275, 392, 154, 123, '#dc9061')
  oval(-222, 397, 82, 91, '#79b4a3')
  oval(-350, 374, 63, 60, '#f5c777')

  // Recessed, scalloped shore, shallows and glints under the bridge.
  const lake = new Path2D()
  lake.moveTo(-288, -48)
  lake.bezierCurveTo(-286, -242, -152, -181, -50, -280)
  lake.bezierCurveTo(72, -410, 273, -320, 296, -48)
  lake.bezierCurveTo(302, 86, 130, 224, -25, 205)
  lake.bezierCurveTo(-143, 169, -295, 111, -288, -48)
  lake.closePath()
  c.fillStyle = '#78bfb2'
  c.fill(lake)
  for (const [width, color] of [[30, '#527b50'], [18, '#ccb987']] as const) {
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke(lake)
  }
  c.clip(lake)
  c.translate(0, -65)
  c.scale(0.87, 0.82)
  c.translate(0, 65)
  c.fillStyle = '#4a9fa0'
  c.fill(lake)
  oval(32, -12, 151, 162, '#378e96')
  for (let i = 0; i < 115; i++) {
    c.fillStyle = i % 4 === 0 ? '#dcf6ce' : '#97ded490'
    c.fillRect(random() * 700 - 350, random() * 670 - 361, 12 + random() * 37, 6)
  }
  c.restore()
}

function moonBridge(b: DistrictBuilder) {
  const z = -48, height = (x: number) => 4 + 64 * (1 - (x / 320) ** 2)
  for (let i = -20; i < 20; i++) {
    const x = i * 16 + 8, angle = Math.atan(-x / 800)
    b.box(x, z, height(x) - 9, 16 / Math.cos(angle), 88, 10, i % 2 ? '#b87752' : '#ca8858', 0, 0, angle)
  }
  for (const side of [-1, 1]) {
    const edge = z + side * 43
    for (let x = -320; x <= 320; x += 64) {
      const y = height(x)
      if (Math.abs(x) === 192 || Math.abs(x) === 64) {
        b.box(x, edge, 0, 22, 23, 12, stone)
        b.box(x, edge, 12, 13, 14, y - 12, wood)
      }
      b.box(x, edge, y - 10, 8, 8, 51, red)
      b.box(x, edge, y + 41, 12, 12, 5, gold)
      if (x === 320) continue
      for (const h of [-6, 14, 34]) {
        b.beam(x, y + h, edge, x + 64, height(x + 64) + h, edge, h === 14 ? 4 : 7, h === 34 ? red : wood)
      }
    }
  }
}

// An open red timber pavilion. Each tier flares out to upturned hip ridges.
function pavilion(b: DistrictBuilder) {
  const x = -152, z = -390
  b.cylinder(x, z, 0, 128, 133, 10, '#908e78', 8)
  b.cylinder(x, z, 10, 122, 124, 10, stone, 8)
  b.cylinder(x, z, 20, 104, 104, 6, '#bc8462', 8)
  for (const side of [-1, 1]) {
    b.box(x + side * 129, z, 0, 30, 86, 8, stone)
    b.box(x + side * 120, z, 8, 20, 86, 7, '#b8b59e')
  }
  const point = (angle: number, r: number) => [x + r * Math.sin(angle), z + r * Math.cos(angle)]
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) * tau / 8
    const [px, pz] = point(a, 90), [nx, nz] = point(a + tau / 8, 90)
    b.cylinder(px, pz, 26, 11, 12, 10, stone, 8)
    b.cylinder(px, pz, 36, 7, 7, 100, red, 8)
    b.box(px, pz, 125, 23, 23, 10, gold)
    b.box(px, pz, 135, 32, 32, 12, wood)
    b.beam(px, 121, pz, nx, 121, nz, 10, '#1b786c')
    if (i !== 1 && i !== 5) {
      b.beam(px, 54, pz, nx, 54, nz, 7, red)
      b.beam(px, 39, pz, nx, 39, nz, 14, wood)
    }
    if (i % 2 === 0) {
      const [lx, lz] = point(a, 132)
      b.cylinder(lx, lz, 121, 2, 2, 29, wood, 6)
      b.cylinder(lx, lz, 95, 11, 11, 26, '*#ff8f48', 8)
      b.cylinder(lx, lz, 90, 7, 6, 5, gold, 8)
    }
  }
  function roof(base: number, r: number, rise: number) {
    b.cylinder(x, z, base, r, r, 8, wood, 8)
    b.cylinder(x, z, base + 8, r * 0.60, r, rise * 0.28, '#457779', 8)
    b.cylinder(x, z, base + 8 + rise * 0.28, 14, r * 0.60, rise * 0.72, tile, 8)
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8
      const [ox, oz] = point(a, r), [mx, mz] = point(a, r * 0.60), [tx, tz] = point(a, r + 13)
      const [ix, iz] = point(a, 14)
      b.beam(ox, base + 10, oz, mx, base + 11 + rise * 0.28, mz, 7, '#86a394')
      b.beam(mx, base + 11 + rise * 0.28, mz, ix, base + 10 + rise, iz, 6, '#86a394')
      b.beam(ox, base + 10, oz, tx, base + 23, tz, 8, '#dfbe72')
    }
  }
  roof(144, 165, 64)
  b.cylinder(x, z, 173, 64, 64, 42, red, 8)
  b.cylinder(x, z, 198, 65, 65, 5, gold, 8)
  roof(211, 106, 68)
  b.cylinder(x, z, 287, 6, 16, 17, gold, 8)
  b.cylinder(x, z, 304, 1, 7, 18, '#ffda82', 8)
  b.box(x, z + 91, 95, 75, 8, 31, gold)
  b.sign(x, z + 97, 110, 70, 26, '望霞亭', '#254440', '#ffdd90')
}

function playground(b: DistrictBuilder) {
  // Small climbing tower with a slide and a pair of swings on a rubber court.
  const teal = '#387a78', yellow = '#ffbd4f'
  for (const x of [-376, -320]) for (const z of [336, 394])
    b.box(x, z, 0, 7, 7, 110, teal)
  b.box(-348, 365, 48, 68, 70, 8, yellow)
  b.cylinder(-348, 365, 110, 7, 65, 42, '#d85c43', 4)
  b.box(-348, 365, 152, 4, 4, 24, wood)
  b.box(-331, 365, 163, 32, 3, 15, yellow)
  for (let h = 6; h <= 48; h += 9) b.box(-348, 336, h, 50, 5, 5, yellow)
  b.box(-348, 438, 25, 42, 103, 6, yellow, 0, 0.51)
  for (const x of [-370, -326]) b.beam(x, 62, 393, x, 12, 483, 7, '#de644b')
  for (const x of [-266, -161]) {
    for (const z of [352, 431]) b.beam(x, 0, z, x, 86, 392, 7, teal)
    b.beam(x, 24, 363, x, 24, 420, 5, teal)
  }
  b.box(-214, 392, 84, 123, 9, 9, yellow)
  for (const x of [-235, -191]) {
    for (const d of [-13, 13]) b.beam(x + d, 26, 389, x + d, 84, 392, 3, '#53585a')
    b.box(x, 389, 22, 32, 18, 5, '#ee6047')
  }
}

export function cityPark(b: DistrictBuilder) {
  garden(b.ground)
  moonBridge(b)
  pavilion(b)
  playground(b)
  const random = rng(3138)
  for (const [x, z] of [[-440, -536], [-369, -447], [-267, -584], [-120, -591], [90, -574], [271, -556], [432, -490],
    [-440, -228], [-436, 40], [-422, 208], [436, -206], [440, 164], [440, 340], [395, 590], [-425, 538]]) b.tree(x, z)

  // Clumps of flowering trees with two-toned crowns along the garden walk.
  for (const [x, z] of [[-386, -334], [18, -548], [329, -374], [421, -113], [-425, 135], [-320, 578], [312, 582], [191, 295]]) {
    b.cylinder(x, z, 0, 7, 12, 94, '#74503d', 7)
    for (let i = 0; i < 6; i++) {
      const a = i * tau / 5, r = i === 5 ? 0 : 43, h = i === 5 ? 138 : 83 + random() * 30
      const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r
      b.beam(x, 46, z, cx, h, cz, 8, '#785741')
      b.cylinder(cx, cz, h - 14, 44, 31, 29, '#db8891', 8)
      b.cylinder(cx, cz, h + 15, 29, 44, 23, i % 2 ? '#ffbdaf' : '#f5aba9', 8)
      b.cylinder(cx + 3, cz, h + 38, 16, 26, 10, '#ffdbbf', 8)
    }
  }

  for (const [x, z] of [[-223, -144], [-191, 14], [-113, 106], [31, 154], [201, 59], [205, -143], [98, -258], [18, -209]]) {
    for (let i = 0; i < 7; i++) {
      const px = x + random() * 60 - 30, pz = z + random() * 38 - 19
      b.cylinder(px, pz, 0, 9 + random() * 6, 8, 3 + i * 0.35, i % 2 ? '#659557' : '#8bb755', 7)
    }
    b.cylinder(x, z, 4, 12, 7, 8, '#ff9e99', 7)
    b.cylinder(x, z, 12, 6, 9, 5, '#ffe5b7', 7)
  }

  for (const [x, z] of [[-25, 348], [269, 365], [456, 510], [122, -533], [-442, -151], [190, 612], [-194, 540], [-411, 273]]) {
    b.cylinder(x, z, 0, 53, 54, 10, stone, 10)
    b.cylinder(x, z, 10, 45, 49, 14, '#4d8350', 10)
    for (let i = 0; i < 18; i++) {
      const angle = i * 2.4, radius = Math.sqrt(i) * 9
      b.box(x + Math.sin(angle) * radius, z + Math.cos(angle) * radius, 24, 12, 12, 6 + random() * 9,
        ['#ff996b', '#ffcf59', '#fff4c8', '#ed7181'][i % 4])
    }
  }

  for (const [x, z] of [[-121, 323], [278, 236], [193, 465], [182, -480]]) {
    for (const dx of [-33, 33]) b.box(x + dx, z, 0, 8, 29, 17, '#50605d')
    for (let i = -1; i <= 1; i++) b.box(x, z + i * 10, 17, 95, 9, 5, '#bd7648')
    b.box(x, z - 13, 22, 95, 5, 19, '#a3643c')
  }
  for (const [x, z] of [[-382, 81], [-276, -202], [-330, 225], [-73, 594], [76, 594], [144, 459], [375, 89],
    [393, -222], [242, -252], [5, -366], [-239, -255], [420, 65]]) {
    b.box(x, z, 0, 21, 21, 10, stone)
    b.box(x, z, 10, 9, 9, 51, tile)
    b.box(x, z, 61, 23, 23, 28, '*#ffdb8d')
    b.pool(x, z, 132)
    b.box(x, z, 89, 36, 36, 7, tile)
    b.box(x, z, 96, 21, 21, 6, '#557a76')
  }

  b.box(-187, 617, 0, 196, 50, 15, '#938f77')
  b.box(-187, 617, 15, 183, 33, 66, stone)
  b.box(-187, 617, 81, 196, 42, 9, '#f1ead6')
  b.sign(-187, 636, 48, 161, 48, '栖霞公园', '#25564b', '#ffedb3')
}
