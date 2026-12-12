import { rng } from '../pixel/noise'
import { apartmentEntrances } from '../cityLayout'
import type { DistrictBuilder } from './districtBuilder'

const ivory = '#fff0ce', stone = '#b9a894', iron = '#3d5558', wood = '#ac6744'
const light = '*#ffdf91', leaf = '#537442', lime = '#98bb62', shade = '#455b69'
const flags = ['#e98f66', '#f8e2ad', '#7fbacf', '#f6f4df', '#87afa9']
const windows = ['#557383', '#7896a0', '#86a9ab', '#547989']

function residence(b: DistrictBuilder, index: number) {
  const { x, z: landing } = apartmentEntrances[index]
  const z = landing - 48, mid = z - 150
  const random = rng(369 + index)
  const floors = index === 0 ? 5 : 4, top = floors * 94
  const wall = index === 0 ? '#f0d3ac' : '#edbe97'
  const accent = index === 0 ? '#518c84' : '#b95837'
  const trim = index === 0 ? '#366260' : '#93432d'
  const glass = () => random() < 0.46 ? { daytime: '#8caab2', night: '#ffe3a7' }
    : windows[Math.floor(random() * windows.length)]

  // A projecting stairwell separates two flats on each floor.
  b.box(x, mid, 0, 388, 300, top, wall)
  b.box(x, mid, 0, 396, 308, 17, stone)
  b.box(x, z, 0, 74, 32, top + 8, trim)
  for (const s of [-1, 1]) {
    b.box(x + s * 34, z + 15, 0, 7, 9, top + 10, ivory)
    b.box(x + s * 181, z + 3, 0, 8, 10, top, ivory)
    b.box(x + s * 154, z - 301, 0, 10, 9, top, accent)
  }
  for (let f = 0; f < floors; f++) {
    const y = 94 * f
    b.box(x, mid, y + 87, 398, 308, 7, ivory)
    if (f) {
      b.box(x, z + 17, y + 11, 37, 5, 61, '#90aba9')
      b.box(x, z + 21, y + 11, 4, 4, 61, iron)
      b.box(x, z + 21, y + 37, 40, 4, 4, ivory)
    }
    for (const s of [-1, 1]) {
      const px = x + s * 108
      // Recessed French windows, continuous lower spandrel and open handrail.
      b.box(px, z + 3, y + 6, 102, 7, 68, iron)
      for (const j of [-1, 0, 1]) b.box(px + j * 31, z + 7, y + 9, 28, 4, 61, glass())
      b.box(px, z + 16, y, 134, 47, 7, ivory)
      b.box(px, z + 35, y + 7, 128, 6, 15, accent)
      b.box(px, z + 35, y + 30, 132, 5, 4, ivory)
      for (const j of [-1, 1]) {
        b.box(px + j * 62, z + 19, y + 7, 6, 37, 25, ivory)
        b.box(px + j * 22, z + 35, y + 21, 4, 4, 10, iron)
      }
      if ((f + index + s + 1) % 3 === 0) {
        b.box(px, z + 24, y + 65, 102, 3, 3, iron)
        for (let n = 0; n < 3; n++) {
          const col = flags[Math.floor(random() * flags.length)]
          b.box(px - 31 + n * 31, z + 24, y + 40, 18, 4, 25, col)
          if (n !== 2) b.box(px - 31 + n * 31, z + 24, y + 56, 26, 4, 8, col)
        }
      } else {
        const p = px + (random() > 0.5 ? -28 : 28)
        b.box(p, z + 39, y + 20, 44, 14, 13, wood)
        for (const j of [-1, 0, 1]) {
          b.box(p + j * 12, z + 39, y + 33, 14, 15, 9 + random() * 7, j ? leaf : lime)
          b.box(p + j * 12, z + 44, y + 42, 7, 7, 6, j ? '#ef836d' : '#ffdf78')
        }
      }
      // Narrow end elevations with balcony vents and an outdoor AC unit.
      for (const t of [-1, 1]) {
        const pz = mid + t * 76
        b.box(x + s * 196, pz, y + 22, 6, 65, 51, ivory)
        b.box(x + s * 199, pz, y + 26, 4, 56, 42, glass())
        b.box(x + s * 202, pz, y + 26, 3, 4, 42, iron)
        b.box(x + s * 201, pz, y + 21, 10, 70, 6, stone)
      }
      b.box(x + s * 196, mid, y + 12, 8, 38, 76, accent)
      b.box(x + s * 204, mid, y + 22, 15, 36, 22, ivory)
      for (let n = 0; n < 3; n++) b.box(x + s * 212, mid, y + 26 + n * 5, 3, 24, 2, shade)
      for (const j of [44, 120]) {
        b.box(x + s * j, z - 302, y + 24, 58, 6, 51, ivory)
        b.box(x + s * j, z - 306, y + 28, 49, 4, 43, glass())
        b.box(x + s * j, z - 309, y + 28, 4, 4, 43, iron)
      }
    }
  }

  b.box(x, z + 28, 0, 76, 58, 5, stone)
  b.box(x, z + 25, 5, 72, 44, 4, ivory)
  b.box(x, z + 18, 9, 48, 6, 56, shade)
  for (const s of [-1, 1]) {
    b.box(x + s * 11, z + 22, 15, 17, 4, 45, '*#ffd38e')
    b.box(x + s * 39, z + 44, 0, 7, 7, 71, iron)
  }
  b.box(x, z + 30, 68, 96, 57, 8, ivory)
  b.box(x, z + 56, 74, 90, 6, 25, accent)
  b.sign(x, z + 61, 86, 84, 24, (index + 1) + ' 号楼', accent, ivory)
  b.box(x, z + 45, 65, 43, 7, 4, light)
  b.pool(x, z + 74, 122)

  if (index === 0) {
    // Flat roof with a stair head, ribbed water tank and tilted collectors.
    b.box(x, mid, top, 410, 320, 13, trim)
    b.box(x, mid, top + 13, 403, 315, 10, ivory)
    const y = top + 23
    b.box(x, mid, y, 381, 294, 2, '#99a8a2')
    b.box(x + 85, mid - 67, y, 120, 83, 70, wall)
    b.box(x + 85, mid - 67, y + 70, 134, 99, 9, accent)
    b.box(x + 58, mid - 24, y + 2, 34, 5, 55, trim)
    b.cylinder(x - 87, mid - 63, y + 2, 50, 50, 63, '#9aa9ae')
    for (const h of [10, 37, 62]) b.cylinder(x - 87, mid - 63, y + h, 52, 52, 6, '#dbe2dc')
    b.cylinder(x - 87, mid - 63, y + 68, 22, 22, 6, shade)
    for (const s of [-1, 1]) {
      const cx = x + s * 90
      b.box(cx, mid + 39, y, 126, 9, 28, iron)
      b.box(cx, mid + 72, y + 18, 145, 90, 6, ivory, 0, 0.34)
      for (let i = -2; i <= 2; i++) {
        b.box(cx + 27 * i, mid + 73, y + 23, 24, 82, 3, '#416781', 0, 0.34)
        b.box(cx + 27 * i, mid + 74, y + 26, 24, 3, 2, '#87a7bd')
      }
    }
  } else {
    // A lower tiled gable and three small skylights break the roof silhouette.
    for (let i = 0; i < 9; i++) b.box(x, mid, top + 5 * i, 384, 299 - 32 * i, 5, wall)
    for (const s of [-1, 1]) {
      b.box(x, mid + s * 79, top + 16, 417, 177, 14, accent, 0, s * 0.29)
      for (let i = -6; i <= 6; i++) b.box(x + i * 33, mid + s * 80, top + 29, 4, 177, 4, trim, 0, s * 0.29)
    }
    b.box(x, mid, top + 49, 427, 18, 10, trim)
    for (const i of [-1, 0, 1]) {
      b.box(x + i * 98, mid + 84, top + 30, 58, 61, 7, ivory, 0, 0.29)
      b.box(x + i * 98, mid + 85, top + 37, 49, 52, 6, shade, 0, 0.29)
    }
  }
}

function playCourt(b: DistrictBuilder) {
  // Raised timber play tower with a ladder and a two-tone slide.
  const x = 221, z = 183
  for (const dx of [-36, 36]) for (const dz of [-34, 34]) {
    b.box(x + dx, z + dz, 0, 7, 7, 125, wood)
  }
  b.box(x, z, 60, 85, 79, 8, '#ffcf83')
  b.cylinder(x, z, 122, 8, 79, 41, '#d25b41', 4)
  b.cylinder(x, z, 162, 5, 8, 9, '#ffd66b')
  for (const s of [-1, 1]) {
    b.box(x + s * 36, z, 70, 6, 65, 24, '#ffbd48')
    b.beam(x + s * 22, 4, z - 70, x + s * 22, 65, z - 36, 6, iron)
    b.beam(x + s * 25, 77, z + 35, x + s * 25, 16, z + 151, 9, '#e87539')
  }
  for (let i = 1; i <= 5; i++) b.box(x, z - 70 + i * 6, i * 11, 45, 7, 6, '#ffd86f')
  b.box(x, z + 93, 33, 48, 135, 7, '#ffb934', 0, 0.49)
  b.box(x, z + 162, 3, 53, 27, 6, '#ffb934')

  // A-frame swings.
  for (const px of [322, 435]) for (const side of [-1, 1]) {
    b.beam(px, 2, 184 + side * 42, px, 94, 184, 7, '#347f81')
  }
  b.box(378, 184, 90, 142, 9, 9, '#ffc049')
  for (const px of [353, 404]) {
    for (const side of [-1, 1]) b.box(px + side * 15, 184, 22, 3, 3, 73, iron)
    b.box(px, 184, 18, 36, 20, 6, '#ed7951')
  }
}

function gate(b: DistrictBuilder) {
  const teal = '#2d6464'
  // Two piers and a broad nameplate straddle the approach.
  for (const s of [-1, 1]) {
    b.box(s * 94, 598, 0, 28, 42, 118, stone)
    b.box(s * 94, 619, 18, 12, 5, 84, ivory)
    b.box(s * 94, 622, 60, 9, 6, 21, light)
    b.box(s * 60, 625, 0, 9, 9, 27, iron)
    b.box(s * 60, 625, 19, 10, 10, 5, '#ebb768')
  }
  b.box(0, 599, 112, 222, 47, 53, teal)
  b.box(0, 599, 165, 239, 60, 6, '#efc275')
  b.box(0, 599, 171, 249, 63, 8, iron)
  b.sign(0, 625, 139, 211, 47, '梧 桐 公 寓', teal, '#ffe7ac')
  // Guard booth and a half-raised striped barrier.
  b.box(-174, 575, 0, 115, 104, 86, '#efcfa5')
  b.box(-174, 575, 33, 118, 107, 40, shade)
  for (const x of [-231, -176, -117]) for (const z of [523, 627]) {
    b.box(x, z, 32, 7, 8, 44, ivory)
  }
  b.box(-174, 575, 83, 135, 126, 12, teal)
  b.box(-174, 575, 95, 128, 121, 5, ivory)
  b.box(72, 558, 0, 15, 14, 45, '#e76d47')
  for (let i = 0; i < 8; i++) {
    b.beam(72 - i * 10, 40 + i * 11, 557, 62 - i * 10, 51 + i * 11, 557, 6, i % 2 ? ivory : '#cf513b')
  }
  // Self-service parcel lockers under a rain canopy.
  b.box(302, 484, 0, 223, 37, 82, teal)
  for (let i = 0; i < 9; i++) {
    if (i === 4) continue
    const x = 302 + (i - 4) * 24
    for (let j = 0; j < 4; j++) {
      b.box(x, 504, 4 + j * 19, 21, 5, 16, i % 3 ? ivory : '#f5ac48')
      b.box(x + 5, 507, 10 + j * 19, 5, 3, 3, shade)
    }
  }
  b.box(302, 505, 44, 19, 5, 19, '*#96dcd1')
  b.box(302, 491, 82, 238, 68, 8, '#e9933e')
  b.box(302, 518, 88, 144, 9, 25, teal)
  b.sign(302, 525, 100, 135, 24, '自助快递柜', teal, ivory)
}

export function apartments(b: DistrictBuilder) {
  const c = b.ground
  c.save()
  function patch(x: number, z: number, w: number, d: number, radius: number, color: string) {
    c.fillStyle = color
    c.beginPath()
    c.roundRect(x - w / 2, z - d / 2, w, d, radius)
    c.fill()
  }

  // The central walk and western lane remain clear from the street to each lobby.
  patch(0, 0, 1032, 1332, 36, '#889e57')
  function path(x: number, z: number, w: number, d: number) {
    patch(x, z, w + 16, d + 16, 15, '#dbd4b8')
    patch(x, z, w, d, 10, '#d2b788')
  }
  path(0, 52, 128, 1224)
  path(-42, 0, 944, 101)
  path(0, 547, 889, 114)
  for (const { x, z } of apartmentEntrances) {
    path(x, z / 2 - 10, 92, -z + 40)
    patch(x, z - 208, 433, 356, 21, '#65724a')
    patch(x, z - 215, 416, 353, 14, '#bdb69e')
  }
  for (let z = 81; z < 472; z += 36) patch(0, z, 124, 5, 0, '#bfa47d')
  for (const x of [-270, 270]) path(x, 60, 83, 94)
  patch(-276, 238, 358, 302, 90, '#ecdbb5')
  patch(-276, 238, 323, 275, 75, '#cfb18d')
  patch(283, 236, 373, 305, 57, '#eae0c4')
  patch(283, 236, 351, 283, 49, '#57a8a0')
  patch(219, 236, 166, 255, 78, '#ef9669')
  patch(375, 187, 139, 139, 69, '#f9cd6c')
  for (let i = 0; i < 5; i++) {
    patch(318 + i * 26, 307 + (i % 2) * 28, 24, 24, 9, i % 2 ? ivory : '#f5c577')
  }
  patch(305, 511, 268, 130, 19, '#b7b9ab')
  c.restore()

  apartmentEntrances.forEach((_, index) => residence(b, index))
  playCourt(b)
  gate(b)

  // Low brick wall and clipped hedge, with a gap at each street entrance.
  function hedge(x: number, z: number, w: number, d: number) {
    b.box(x, z, 0, w, d, 22, stone)
    b.box(x, z, 22, w - 3, d - 3, 19, leaf)
    b.box(x, z, 41, w - 7, d - 7, 6, '#86ab59')
  }
  hedge(0, -645, 1000, 32)
  hedge(501, 0, 31, 1281)
  for (const s of [-1, 1]) {
    hedge(-501, s * 365, 31, 568)
    hedge(s * 309, 642, 384, 32)
    b.box(-499, s * 78, 0, 37, 28, 65, stone)
    b.box(-499, s * 78, 65, 40, 32, 7, ivory)
    b.box(-499, s * 78, 72, 19, 19, 18, light)
  }
  for (const x of [-365, -166, 245, 373]) {
    const z = x < 0 ? 379 : 622
    b.box(x, z, 0, 120, 22, 12, wood)
    b.box(x, z, 12, 124, 25, 6, '#d79063')
    for (let i = 0; i < 8; i++) {
      const px = x - 49 + i * 14
      b.box(px, z, 18, 15, 20, 10 + i % 3 * 3, i % 2 ? leaf : lime)
      b.box(px, z + (i % 2 ? 4 : -4), 28 + i % 3 * 3, 9, 9, 7, i % 2 ? '#ffe383' : '#ff8864')
    }
  }

  // A broad shade tree, octagonal planter, four benches and walkway lanterns.
  b.cylinder(-276, 236, 0, 79, 81, 18, wood, 8)
  b.cylinder(-276, 236, 18, 72, 72, 8, lime, 8)
  for (const s of [-1, 1]) {
    for (const x of [-392, -160]) {
      const z = 236 + s * 65
      for (const dx of [-33, 33]) b.box(x + dx, z, 0, 9, 27, 16, iron)
      b.box(x, z, 16, 90, 27, 7, wood)
      b.box(x, z + s * 12, 23, 90, 5, 17, '#dba267')
    }
    for (const z of [-44, 260, 460]) {
      b.box(s * 78, z, 0, 7, 7, 75, iron)
      b.box(s * 78, z, 75, 15, 15, 17, light)
      b.pool(s * 78, z, 131)
      b.box(s * 78, z, 92, 21, 21, 5, iron)
    }
  }
  for (const [x, z] of [
    [-276, 236], [-403, 431], [-247, 438], [-407, 550], [-389, -130], [-106, -117],
    [407, -557], [169, -536], [0, -550], [433, 429], [132, 434],
  ]) b.tree(x, z)
}
