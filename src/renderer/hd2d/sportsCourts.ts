import type { DistrictBuilder } from './districtBuilder'

// Both long axes run north to south. Court markings are in metres, with
// wider paint than regulation so the lines survive the six-unit raster.
const metre = 18
const mid = -36
const basketball = -244, tennis = 132
const metal = '#344f55', teal = '#166862', ivory = '#fff4d9', orange = '#f48840'
const sides = [-1, 1]

function surfacing(c: CanvasRenderingContext2D) {
  c.save()
  c.fillStyle = '#d3ceba'
  c.fillRect(-522, -372, 1044, 744)
  c.fillStyle = '#9fa68f'
  for (let x = -498; x < 522; x += 48) c.fillRect(x, -372, 2, 744)
  for (let z = -348; z < 372; z += 48) c.fillRect(-522, z, 1044, 2)
  c.fillStyle = '#94b861'
  c.fillRect(-522, -372, 1044, 40)
  c.fillRect(358, 62, 164, 310)
  c.fillRect(-522, 302, 334, 70)
  c.fillStyle = '#cda875'
  c.fillRect(305, -92, 14, 390)
  c.fillRect(305, -6, 217, 14)
  c.fillRect(-45, 278, 364, 14)
  c.fillRect(-6, 278, 14, 94)
  c.fillStyle = '#ac5340'
  c.fillRect(basketball - 171, mid - 288, 342, 576)
  c.fillStyle = '#418b7b'
  c.fillRect(tennis - 147, mid - 288, 294, 576)

  c.translate(basketball, mid)
  c.scale(metre, metre)
  c.lineWidth = 0.30
  c.strokeStyle = ivory
  c.fillStyle = '#db744a'
  c.fillRect(-7.5, -14, 15, 28)
  c.strokeRect(-7.5, -14, 15, 28)
  c.beginPath()
  c.moveTo(-7.5, 0)
  c.lineTo(7.5, 0)
  c.moveTo(1.8, 0)
  c.arc(0, 0, 1.8, 0, Math.PI * 2)
  c.stroke()
  for (const s of sides) {
    c.save()
    c.scale(1, s)
    c.fillStyle = '#aa4433'
    c.fillRect(-2.45, 8.2, 4.9, 5.8)
    c.strokeRect(-2.45, 8.2, 4.9, 5.8)
    c.beginPath()
    c.arc(0, 8.2, 1.8, 0, Math.PI * 2)
    c.stroke()
    // The corner straights meet a 6.75 m arc centred under the hoop.
    const a = Math.acos(6.6 / 6.75)
    c.beginPath()
    c.moveTo(-6.6, 14)
    c.arc(0, 12.425, 6.75, Math.PI + a, Math.PI * 2 - a)
    c.lineTo(6.6, 14)
    c.stroke()
    c.restore()
  }
  c.translate((tennis - basketball) / metre, 0)
  c.fillStyle = '#426da3'
  c.fillRect(-5.485, -11.885, 10.97, 23.77)
  c.fillStyle = '#518bb9'
  c.fillRect(-4.115, -11.885, 8.23, 23.77)
  c.strokeRect(-5.485, -11.885, 10.97, 23.77)
  c.strokeRect(-4.115, -11.885, 8.23, 23.77)
  c.strokeRect(-4.115, -6.4, 8.23, 12.8)
  c.beginPath()
  c.moveTo(0, -6.4)
  c.lineTo(0, 6.4)
  c.stroke()
  c.restore()
}

function basketsAndNet(b: DistrictBuilder) {
  for (const s of sides) {
    const post = mid + s * 268
    const board = mid + s * 12.8 * metre, ring = mid + s * 12.425 * metre
    b.box(basketball, post, 0, 28, 23, 7, metal)
    b.box(basketball, post, 7, 9, 9, 57, teal)
    b.box(basketball, post, 6, 19, 16, 32, '#254974')
    b.beam(basketball, 40, post, basketball, 62, board, 6, teal)
    b.beam(basketball, 61, post, basketball, 61, board, 6, teal)
    b.box(basketball, board, 50, 36, 4, 24, ivory)
    b.box(basketball, board - s * 2.5, 54, 14, 1, 11, '#cf4730')
    b.box(basketball, board - s * 3.5, 56, 10, 1, 7, ivory)
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4
      b.box(basketball + 5 * Math.cos(angle), ring + 5 * Math.sin(angle), 54, 2, 4.5, 2, '#ef4a25', -angle)
      if (i % 2 === 0)
        b.beam(basketball + 5 * Math.cos(angle), 54, ring + 5 * Math.sin(angle),
          basketball + 3 * Math.cos(angle), 47, ring + 3 * Math.sin(angle), 1.5, ivory)
    }
    b.box(tennis + s * 115, mid, 0, 5, 5, 22, metal)
    b.beam(tennis + s * 115, 20, mid, tennis, 17, mid, 3, ivory)
  }
  for (let x = -110; x <= 110; x += 10) b.box(tennis + x, mid, 0, 2, 2, 17, metal)
  for (const y of [4, 10, 15]) b.box(tennis, mid, y, 230, 2, 1.5, metal)
}

function barrier(b: DistrictBuilder, x: number, z: number, span: number, vertical: boolean) {
  const count = Math.ceil(span / 20)
  for (let i = 0; i <= count; i++) {
    const offset = (i / count - 0.5) * span, size = i % 4 === 0 || i === count ? 5 : 1.7
    b.box(x + (vertical ? 0 : offset), z + (vertical ? offset : 0), 0, size, size, 56, teal)
  }
  for (const y of [4, 20, 36, 53])
    b.box(x, z, y, vertical ? 3 : span, vertical ? span : 3, y === 53 ? 4 : 1.7, teal)
}

function kiosk(b: DistrictBuilder) {
  // Movable shutters, a recessed counter and a drinks fridge.
  b.box(418, -201, 0, 162, 145, 10, '#959d8d')
  b.box(418, -215, 10, 150, 116, 84, '#eac391')
  b.box(403, -156, 36, 91, 4, 47, '#354c50')
  for (const height of [41, 61]) {
    for (let i = 0; i < 6; i++) b.box(367 + 14 * i, -151, height, 8, 7, 13, [orange, '#87c6cd', ivory][i % 3])
    b.box(403, -150, height - 4, 91, 12, 4, '#976041')
  }
  b.box(403, -150, 10, 100, 16, 23, teal)
  b.box(403, -139, 33, 106, 31, 6, ivory)
  b.box(472, -146, 10, 33, 27, 70, teal)
  b.box(472, -131, 26, 26, 4, 38, '*#84d5d3')
  b.box(472, -131, 67, 25, 3, 8, '*#ffdfa5')
  for (let i = 0; i < 14; i++) b.box(340 + 12 * i, -144, 79, 12, 39, 8, i % 2 ? orange : ivory, 0, 0.29)
  b.box(418, -217, 94, 172, 139, 14, teal)
  b.box(418, -218, 108, 145, 114, 4, '#5f9791')
  b.box(418, -158, 96, 132, 9, 40, metal)
  b.sign(418, -151, 116, 124, 33, '运动驿站', teal, ivory)
}

export function sportsCourts(b: DistrictBuilder) {
  surfacing(b.ground)
  basketsAndNet(b)
  kiosk(b)
  for (const [x, halfWidth, door] of [[basketball, 171, 1], [tennis, 147, -1]]) {
    for (const s of sides) {
      barrier(b, x, mid + 288 * s, halfWidth * 2, false)
      // The two side openings share the access path between courts.
      barrier(b, x + halfWidth * door, mid + s * 162, 252, true)
    }
    barrier(b, x - halfWidth * door, mid, 576, true)
  }

  // Three banks of west-side bleachers, leaving room for stair aisles.
  for (const z of [-203, -36, 131]) {
    for (let row = 0; row < 3; row++) {
      const x = -433 - row * 29, height = 16 + row * 15
      b.box(x, z, 0, 29, 143, height, '#aaa998')
      for (let place = -2; place <= 2; place++) {
        const color = (place + row) % 3 ? '#498d97' : orange
        b.box(x, z + place * 27, height, 23, 22, 5, color)
        b.box(x - 10, z + place * 27, height + 5, 4, 22, 13, color)
      }
    }
  }
  for (const x of [-415, -73, 279]) for (const z of [-267, 195]) {
    b.pool(x, z + Math.sign(mid - z) * 76, 289, 215, [0.11, 0.13, 0.134])
    b.box(x, z, 0, 16, 16, 22, metal)
    b.box(x, z, 22, 6, 6, 127, '#748786')
    b.box(x, z, 149, 58, 9, 6, metal)
    for (const s of sides) {
      b.box(x + 15 * s, z, 154, 25, 10, 19, metal)
      b.box(x + 15 * s, z + Math.sign(mid - z) * 5, 154, 21, 7, 15, '*#fff7cd')
    }
  }

  for (const z of [96, 218]) {
    for (const s of sides) b.box(368, z + s * 32, 0, 27, 7, 15, metal)
    b.box(368, z, 15, 28, 94, 6, '#c78a4e')
    b.box(381, z, 21, 5, 94, 19, '#b87842')
  }
  for (const [x, z] of [[434, 117], [447, 260], [-413, 301], [-295, 301]]) b.tree(x, z)
  for (const x of [-468, -249, -33, 172, 385]) {
    b.box(x, -350, 0, 102, 33, 12, '#878d77')
    b.box(x, -350, 12, 96, 27, 26, '#5c894b')
    b.box(x, -350, 38, 88, 22, 8, '#9bbb5e')
  }
  b.box(142, 322, 0, 177, 31, 12, metal)
  b.box(142, 322, 12, 164, 21, 56, teal)
  b.box(142, 322, 68, 172, 24, 7, orange)
  b.sign(142, 335, 40, 148, 42, '邻里球场', teal, ivory)
}
