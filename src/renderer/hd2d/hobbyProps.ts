import { HOBBY_USE } from 'town-shared/studentPlaces'
import type { Kit } from './propKit'
import { BRASS, CREAM, IRON, WHITE, WOOD, cutout, type Build } from './propParts'

// All six pieces fit between the original bed and desk, facing the open aisle.
function station(k: Kit, halfWidth: number, halfDepth: number) {
  k.footprint(halfWidth, halfDepth)
  k.use = { at: HOBBY_USE }
}

// A small inlaid image on the front of a solid board, measured from its top left.
function picture(k: Kit, x: number, y: number, z: number, width: number, height: number,
  rows: string[], palette: Record<string, string>) {
  k.panel(k.side, [x, y, z], [width, 0, 0], [0, -height, 0], [0, 0, 1],
    rows[0].length, rows.length, (u, v) => palette[rows[v][u]] ?? null)
}

/** 林知遥画红顶楼的透视，沈若宁画一株花。木夹、托盘、颜料碟和笔筒。 */
function easel(k: Kit, botanical: boolean) {
  station(k, 40, 23)
  for (const x of [-22, 22]) {
    k.box(x - 4, x + 4, -19, 15, 0, 5, WOOD.dark)
    k.box(x - 3, x + 3, -8, -2, 5, 79, WOOD.mid)
  }
  k.box(-25, 25, -8, -2, 14, 19, WOOD.mid)
  k.box(-4, 4, -8, -2, 18, 100, WOOD.light)
  k.box(-32, 32, -2, 4, 35, 89, { all: CREAM, south: WHITE })
  picture(k, -28, 85, 4.3, 56, 46, botanical ? [
    '......R.....',
    '.....RPR....',
    '....RPYPR...',
    '.....RPR....',
    '......G...L.',
    '.LLG..G..LG.',
    '..LLG.G.GG..',
    '....GGG.....',
    '......G.LGG.',
    '......GG....',
  ] : [
    'SSSSSSSSSSSS',
    'SWWWSSSSSYYS',
    'SSSSSRSSSYYS',
    'SSSSRRRSSSSS',
    'SSSRRRRRDDSS',
    'LLDDDDDDDDDL',
    'GLWBWBWBWWGL',
    'GLWWWWWWWWGG',
    'GGWBWBWBWWGG',
    'LLLLLLLLLLLL',
  ], {
    S: '#89cce6', W: WHITE, B: '#427b9c', R: '#cb5646', D: '#7d413d',
    P: '#ffac91', Y: '#ffd468', L: '#8aba5c', G: '#417656',
  })
  k.box(-9, 9, -4, 6, 86, 92, WOOD.light)
  k.box(-2, 2, 6, 8, 87, 91, BRASS)
  k.box(-39, 39, -8, 21, 30, 35, { all: WOOD.mid, top: WOOD.pale })
  for (const [i, color] of ['#f06452', '#f9c84c', '#4099bc', '#4fb38d'].entries())
    k.prism(-29 + i * 13, 12, 5.5, 35, 39, WHITE, color)
  k.prism(29, 12, 7, 35, 48, '#528791', '#305966')
  for (const x of [26, 32]) {
    const h = x === 26 ? 58 : 63
    k.box(x - 1, x + 1, 11, 13, 48, h, WOOD.mid)
    k.box(x - 2, x + 2, 10, 14, h, h + 5, x === 26 ? '#df675e' : '#5772bb')
  }
}

/** 一台亮着双风扇的塔式机箱，宽屏上是一幅山间日落的像素风壁纸。 */
const gaming: Build = k => {
  station(k, 60, 26)
  const navy = '#24283e', trim = '#55547d', cyan = '#57edf1', pink = '#fb78cf'
  for (const x of [-52, 52]) {
    k.box(x - 4, x + 4, -18, 18, 0, 37, navy)
    k.box(x - 7, x + 7, -22, 22, 0, 4, trim)
  }
  k.box(-60, 60, -25, 25, 36, 42, { all: navy, top: '#434765' })
  k.glow(-57, 57, 25, 26, 38, 40, cyan, true)
  k.box(-33, 1, -18, -4, 42, 45, navy)
  k.box(-21, -11, -16, -9, 45, 53, IRON)
  k.box(-57, 25, -16, -9, 53, 98, navy)
  picture(k, -54, 95, -8.6, 76, 39, [
    'AAAAYAAAAAAAAAA',
    'BABBBAABBBYYBBB',
    'CCCCCBCBCYYYYCC',
    'DDDDDDDDDYYYYDD',
    'EEMEEEEEEEYYMME',
    'MMMMAEEMMEAMMMA',
    'NNMMMAMMMAMMMNN',
    'NNNNMMMMMMMNNNN',
    'NNNNNNNNNNNNNNN',
  ], { A: '#554dbc', B: '#9163dc', C: '#dd7bd4', D: pink, E: '#feb398', Y: '#ffefae', M: '#5750a2', N: navy })
  k.box(32, 55, -21, 11, 42, 86, { all: navy, top: trim })
  for (const y of [83, 63]) {
    picture(k, 35, y, 11.4, 17, 17, ['.CCP.', 'C...P', 'C.W.P', 'C...P', '.CPP.'],
      { C: cyan, P: pink, W: WHITE })
  }
  k.glow(36, 42, 11, 12, 44, 46, pink, true)
  k.box(-47, -2, 5, 20, 42, 45, navy)
  k.panel(k.top, [-46, 45.3, 6], [43, 0, 0], [0, 0, 13], [0, 1, 0], 15, 5,
    (u, v) => (u % 2 || v % 2) ? null : [cyan, WHITE, pink][v / 2])
  k.box(4, 26, 1, 21, 42, 43, trim)
  k.box(11, 20, 5, 17, 43, 48, WHITE)
}

/** 电钢琴的黑键按二三分组，琴谱摊在谱架上，踏板和琴凳留在键盘前。 */
const piano: Build = k => {
  station(k, 58, 35)
  const black = '#282538', plum = '#4c4355'
  for (const x of [-53, 53]) {
    k.box(x - 4, x + 4, -29, 8, 0, 47, plum)
    k.box(x - 5, x + 5, -31, 13, 0, 4, black)
  }
  k.box(-49, 49, -26, -20, 5, 39, black)
  k.box(-17, 17, -20, -9, 0, 9, plum)
  for (const x of [-9, 0, 9]) k.box(x - 2, x + 2, -10, 3, 3, 6, BRASS)
  k.box(-58, 58, -30, 10, 38, 45, black)
  k.box(-58, 58, -30, -9, 45, 57, plum)
  k.box(-51, 51, -10, -8, 48, 51, '#b55651')
  for (let i = 0; i < 21; i++) {
    const x = -50.4 + i * 4.8
    k.box(x, x + 4.3, -9, 11, 45, 49, WHITE)
    if (i % 7 !== 2 && i % 7 !== 6) k.box(x + 3, x + 6, -9, 2, 49, 53, black)
  }
  k.box(-26, 26, -24, -21, 57, 78, black)
  for (const x of [-24, 1]) {
    k.box(x, x + 23, -21, -18, 57, 81, CREAM)
    picture(k, x + 2, 78, -17.6, 19, 18, [
      'ggggggg', '..n..n.', 'gnngnng', '.......', 'ggggggg', '.n..n..', 'nngnngg',
    ], { n: IRON, g: '#c1aba0' })
  }
  for (const x of [-19, 19]) k.box(x - 3, x + 3, 17, 32, 0, 20, black)
  k.box(-25, 25, 15, 35, 19, 26, { all: black, top: '#825862' })
}

/** 胶垫、两层哑铃架，左侧分别放球拍筒或壶铃和运动水壶。 */
function fitness(k: Kit, racket: boolean) {
  station(k, 57, 30)
  k.box(-56, 56, -29, 29, 0, 2, { all: '#377678',
    top: (u, v, nu, nv) => u === 1 || u === nu - 2 || v === 1 || v === nv - 2 ? '#8cd3bb' : '#478b89' })
  for (const x of [-10, 48]) {
    k.box(x - 3, x + 3, -19, -10, 2, 53, IRON)
    k.box(x - 5, x + 5, -25, 13, 2, 6, IRON)
  }
  for (const y of [12, 37]) {
    k.box(-13, 51, -13, 10, y - 4, y, { all: IRON, top: '#798496' })
    for (const x of [4, 34]) {
      const color = y === 12 ? '#34517a' : racket ? '#e97843' : '#b34847'
      k.box(x - 11, x + 11, -4, 2, y + 5, y + 10, '#c2d2d9')
      for (const side of [-9, 9]) k.box(x + side - 4, x + side + 4, -8, 7, y, y + 15, color)
    }
  }
  if (racket) {
    k.prism(-35, -6, 16, 2, 24, '#344c71', IRON, 18)
    cutout(k, -35, -6, 24, [
      '..ooo..', '.owwwo.', 'owgwgwo', 'ogwgwgo', 'owgwgwo', '.owwwo.', '..ooo..', '...w...', '...w...', '...o...',
    ], { o: '#f08344', w: WHITE, g: '#8eb9ca' })
    k.prism(-27, 17, 4, 2, 7, IRON, IRON)
    k.prism(-27, 17, 4, 7, 18, WHITE, CREAM, 8)
  } else {
    const orange = '#e67737'
    k.prism(-34, 9, 13, 2, 9, orange, undefined, 18)
    k.prism(-34, 9, 18, 9, 23, orange)
    k.prism(-34, 9, 18, 23, 29, orange, orange, 13)
    picture(k, -39, 22, 26, 10, 12, ['www', 'w.w', 'www', 'w.w', 'www'], { w: WHITE })
    for (const x of [-44, -24]) k.box(x - 3, x + 3, 6, 12, 27, 45, IRON)
    k.box(-47, -21, 6, 12, 43, 49, IRON)
    k.prism(-45, -18, 8, 2, 47, '#508fb0', WHITE)
    k.prism(-45, -18, 6, 47, 54, IRON, IRON)
  }
}

export const HOBBY_BUILDS: Record<string, Build> = {
  'campus:hobby_drawing': k => easel(k, false),
  'campus:hobby_botanical': k => easel(k, true),
  'campus:hobby_gaming': gaming,
  'campus:hobby_piano': piano,
  'campus:hobby_badminton': k => fitness(k, true),
  'campus:hobby_sport': k => fitness(k, false),
}
