import * as THREE from 'three'
import { ROAD_RADIUS as R, SIDEWALK, CITY_BLOCK as BLOCK, type CityLayout, type DistrictId } from '../cityLayout'
import { PIXEL } from '../grid'
import { rng } from '../pixel/noise'
import type { MapTheme } from '../themes/types'
import { cityBuildings, type CityLot } from './cityBuildings'
import { cityProps, type StreetProp, type StreetLight } from './cityProps'
import { pixelMaterial } from './pixelSampling'
import { texture } from './standee'
import { treeCanvas } from './textures'
import type { Tilt } from './layout'
import { REFLECTION_SKIP } from './reflection'
import { DistrictBuilder } from './districtBuilder'
import { apartments } from './apartments'
import { cityPark } from './cityPark'
import { foodStreet } from './foodStreet'
import { commercialPlaza, officeCampus } from './businessDistricts'
import { sportsCourts } from './sportsCourts'

const builders: Record<DistrictId, (b: DistrictBuilder) => void> = {
  plaza: commercialPlaza, market: foodStreet, park: cityPark,
  courts: sportsCourts, offices: officeCampus, homes: apartments,
}
const outer = (streets: number[]) => [
  ...[3, 2, 1].map(i => streets[0] - i * BLOCK), ...streets,
  ...[1, 2, 3].map(i => streets.at(-1)! + i * BLOCK),
]
type Point = [number, number]

/** Draw asphalt, sidewalks and small details into one pixel texture. The empty centre
 * exposes the original campus terrain including wet pavement, paths and lake. */
function district(city: CityLayout, seed: number) {
  const random = rng(seed + 701)
  const lots: CityLot[] = [], props: StreetProp[] = [], trees: Point[] = [], lights: StreetLight[] = []
  const xs = outer(city.xStreets), zs = outer(city.zStreets)
  const { left, right, north, south } = city.grounds
  const x0 = xs[0], z0 = zs[0], w = xs.at(-1)! - x0, h = zs.at(-1)! - z0
  const canvas = document.createElement('canvas')
  canvas.width = w / PIXEL
  canvas.height = h / PIXEL
  const c = canvas.getContext('2d')!
  c.scale(1 / PIXEL, 1 / PIXEL)
  c.translate(-x0, -z0)
  function rect(x: number, z: number, width: number, depth: number, color: string, radius = 0) {
    c.fillStyle = color
    if (!radius) return c.fillRect(x, z, width, depth)
    c.beginPath()
    c.roundRect(x, z, width, depth, radius)
    c.fill()
  }
  function tree(x: number, z: number) {
    trees.push([x, z])
    rect(x - 30, z - 30, 60, 60, '#626d58', 6)
    rect(x - 36, z - 18, 78, 42, '#273c3344', 18)
  }
  const entrances = city.districts.flatMap(d => d.entrances)
  const inEntry = (x: number, z: number) => entrances.some(p => Math.hypot(x - p.x, z - p.z) < 118)
  rect(x0, z0, w, h, '#666d74')
  for (let i = 0; i < 35000; i++) {
    rect(x0 + random() * w, z0 + random() * h, 8, 6, i % 2 ? '#aaaaaa2e' : '#41465840')
  }
  // Draw road segments between intersections. There are no through-roads inside the quad.
  function road(horizontal: boolean, at: number, start: number, end: number) {
    const span = end - start
    const near = horizontal ? at >= north - 1600 && at <= south + 1600 && end > left - 1600 && start < right + 1600
      : at >= left - 1600 && at <= right + 1600 && end > north - 1600 && start < south + 1600
    const point = (u: number, v: number): Point => horizontal ? [start + u, at + v] : [at + v, start + u]
    const paint = (u: number, v: number, len: number, width: number, color: string) =>
      rect(...point(u, v), horizontal ? len : width, horizontal ? width : len, color)
    paint(216, -3, span - 432, 6, '#e0b667')
    for (const side of [-1, 1]) {
      paint(138, side * (R - 15) - 3, span - 276, 6, '#dad7bc')
      const sign = horizontal ? side : -side
      const heading = horizontal ? sign > 0 ? 'east' : 'west' : sign > 0 ? 'south' : 'north'
      const lampHead = horizontal ? side > 0 ? 'north' : 'south' : side > 0 ? 'west' : 'east'
      const item = (u: number, offset: number, kind: StreetProp['kind'], direction: StreetProp['heading']) => {
        const [x, z] = point(u, side * offset)
        props.push({ kind, x, z, heading: direction, seed: Math.floor(random() * 1e6) })
      }
      const busStop = horizontal && at === city.zStreets.at(-1) && start === city.xStreets[2] && side < 0
      if (busStop) {
        item(438, R + 50, 'stop', lampHead)
        item(438, 52, 'bus', heading)
        paint(300, -R + 6, 276, 6, '#ffd071')
      }
      for (let u = 237; u < span - 180; u += 378) {
        if (busStop && u > 300 && u < 582) continue
        if (near && !inEntry(...point(u, side * (R + 25)))) item(u, R + 25, 'lamp', lampHead)
      }
      for (let u = 318; u < span - 242; u += 210) {
        if (busStop && u < 620) continue
        const spot = point(u, R + 43)
        if (!inEntry(...spot)) tree(...spot)
      }
      for (let u = 304; u < span - 240; u += 288) {
        if (!near || (busStop && u < 680) || random() > 0.33) continue
        item(u + (random() - 0.5) * 75, 48, random() < 0.14 ? 'taxi' : 'car', heading)
      }
      for (const edge of [0, span]) {
        const dir = edge === 0 ? 1 : -1
        for (let i = 0; i < 4; i++)
          paint(edge + dir * (R + 24), side * (9 + i * 24) - 6, dir * 66, 12, '#e7e4d1')
        if (dir === -sign) paint(edge + dir * (R + 102), Math.min(0, side * 87), 8, 87, '#dddccf')
      }
    }
  }
  function pavement(x: number, z: number, dx: number, dz: number) {
    rect(x, z, dx, dz, '#515861', 48)
    rect(x + 6, z + 6, dx - 12, dz - 12, '#e0dcc7', 42)
    rect(x + 15, z + 15, dx - 30, dz - 30, '#bfbeb2', 34)
    for (let i = 48; i < dx - 25; i += 48) rect(x + i, z + 18, 3, dz - 36, '#7c817938')
    for (let j = 48; j < dz - 25; j += 48) rect(x + 18, z + j, dx - 36, 3, '#7c817938')
  }
  pavement(left - SIDEWALK, north - SIDEWALK, right - left + SIDEWALK * 2, south - north + SIDEWALK * 2)
  for (const [i, x] of xs.slice(0, -1).entries()) {
    for (const [j, z] of zs.slice(0, -1).entries()) {
      const dx = xs[i + 1] - x, dz = zs[j + 1] - z
      if (x >= city.xStreets[0] && x < right && z >= city.zStreets[0] && z < south) continue
      pavement(x + R, z + R, dx - 2 * R, dz - 2 * R)
      if (city.districts.some(p => p.x === x + dx / 2 && p.z === z + dz / 2)) continue
      // Keep buildings across the foreground street low enough for a clear view of the plaza.
      const foreground = city.districts.some(p => p.z + p.depth / 2 + R + SIDEWALK === z &&
        p.x === x + dx / 2)
      const distance = Math.max(left - x - dx, x - right, north - z - dz, z - south)
      const near = distance < 450
      const nx = near || random() > 0.25 ? 2 : 1, nz = near || random() > 0.3 ? 2 : 1
      const inset = R + SIDEWALK
      const sx = (dx - 2 * inset) / nx, sz = (dz - 2 * inset) / nz
      for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
        const cx = x + inset + (ix + 0.5) * sx, cz = z + inset + (iz + 0.5) * sz
        if (random() < 0.11) {
          rect(cx - sx / 2 + 24, cz - sz / 2 + 24, sx - 48, sz - 48, '#899957', 40)
          rect(cx - 18, cz - sz / 2, 36, sz, '#cabf9f')
          for (const a of [-1, 1]) for (const b of [-1, 1]) tree(cx + a * sx * 0.25, cz + b * sz * 0.24)
          continue
        }
        const width = Math.min(sx, 720) * (0.89 + random() * 0.11)
        const depth = Math.min(sz, 720) * (0.86 + random() * 0.14)
        const floors = foreground ? 2 + iz * 2 : near ? 2 + Math.floor(random() * (cz > south && cz < south + 840 ? 2 : 4))
          : 4 + Math.floor(random() * 7)
        lots.push({ x: cx, z: cz, width, depth, floors, seed: Math.floor(random() * 1e7) })
        rect(cx - width / 2, cz - depth / 2, width, depth, '#3c454552', 12)
      }
    }
  }
  for (const z of zs) for (let i = 0; i < xs.length - 1; i++) {
    if (z > north && z < south && xs[i] >= city.xStreets[0] && xs[i] < right) continue
    road(true, z, xs[i], xs[i + 1])
  }
  for (const x of xs) for (let i = 0; i < zs.length - 1; i++) {
    if (x > left && x < right && zs[i] >= city.zStreets[0] && zs[i] < south) continue
    road(false, x, zs[i], zs[i + 1])
  }
  c.clearRect(left, north, right - left, south - north)
  // Signals stand on the four corners, clear of the zebra crossings and shop doors.
  const junctions = new Set<string>()
  for (const p of city.districts) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = p.x + sx * (p.width / 2 + R + SIDEWALK)
      const z = p.z + sz * (p.depth / 2 + R + SIDEWALK)
      const key = x + '/' + z
      if (junctions.has(key)) continue
      junctions.add(key)
      for (const s of [-1, 1]) {
        const dx = s * (R + 22), dz = s * (R + 14)
        props.push({ x: x - dx, z: z + dz, heading: s > 0 ? 'south' : 'north', kind: 'signal', seed })
        props.push({ x: x + dz, z: z + dx, heading: s > 0 ? 'west' : 'east', kind: 'signal', seed })
      }
    }
  }
  for (const gate of city.gates) {
    const [x, z] = gate.threshold
    const vertical = gate.id === 'south'
    const axis = vertical ? 1 : 0
    const pathLength = Math.abs(gate.path[axis] - gate.threshold[axis])
    const curb = Math.abs(gate.crossing[axis] - gate.threshold[axis]) - R
    c.save()
    c.translate(x, z)
    if (!vertical) c.rotate(Math.PI / 2)
    rect(-90, -pathLength, 180, pathLength + curb, '#d7c5a4')
    for (let t = -pathLength; t < curb; t += 36) rect(-90, t, 180, 4, '#9c8d78')
    for (let t = -72; t < 90; t += 24) rect(t, curb + 8, 12, R * 2 - 16, '#faf1d9')
    c.restore()
  }
  const neighborhoods = city.districts.map(({ id, x, z, width, depth }) => {
    c.save()
    c.translate(x, z)
    c.beginPath()
    c.rect(-width / 2, -depth / 2, width, depth)
    c.clip()
    const builder = new DistrictBuilder(c, (u, v) => trees.push([x + u, z + v]),
      light => lights.push({ ...light, x: x + light.x, z: z + light.z }))
    builders[id](builder)
    c.restore()
    const neighborhood = builder.build()
    neighborhood.group.name = id
    neighborhood.group.position.set(x, 2, z)
    return neighborhood
  })
  return { x0, z0, w, h, canvas, lots, props, trees, neighborhoods, lights }
}

/** A portrait screen can look several kilometres beyond the detailed blocks. */
function outskirts(x0: number, z0: number, w: number, h: number, seed: number) {
  const random = rng(seed + 212)
  const strips: CityLot[][] = [[], [], [], []]
  const block = (x: number, z: number, strip: number) => {
    const across = random() > 0.5
    for (const side of [-1, 1]) {
      if (random() < 0.12) continue
      const short = 392 + random() * 120, long = 620 + random() * 260
      strips[strip].push({
        x: x + BLOCK / 2 + (across ? side * 272 : 0), z: z + BLOCK / 2 + (across ? 0 : side * 272),
        width: across ? short : long, depth: across ? long : short,
        floors: 3 + Math.floor(random() * 8), seed: Math.floor(random() * 1e7),
      })
    }
  }
  const extra = 8 * BLOCK
  for (let i = 0; i < extra; i += BLOCK) {
    for (let x = x0 - extra; x < x0 + w + extra; x += BLOCK) {
      block(x, z0 - BLOCK - i, 0)
      block(x, z0 + h + i, 1)
    }
    for (let z = z0; z < z0 + h; z += BLOCK) {
      block(x0 - BLOCK - i, z, 2)
      block(x0 + w + i, z, 3)
    }
  }
  return strips
}

/** Low brick piers, iron rails and an open pedestrian gate aligned to each path. */
function boundary(city: CityLayout) {
  const group = new THREE.Group()
  const { left, right, north, south } = city.grounds
  const blocks: Array<{ x: number; z: number; y: number; w: number; d: number; h: number; color: string }> = []
  function side(alongX: boolean, at: number, start: number, end: number, gate?: number) {
    const block = (p: number, len: number, depth: number, y: number, h: number, color: string) =>
      blocks.push({ x: alongX ? p : at, z: alongX ? at : p, y, w: alongX ? len : depth, d: alongX ? depth : len, h, color })
    const pier = (p: number, height: number, width: number) => {
      block(p, width, width, 0, height, '#a66952')
      block(p, width + 6, width + 6, 2, 15, '#806759')
      block(p, width + 10, width + 10, height, 9, '#f1ddae')
    }
    const rails = (from: number, to: number) => {
      const n = Math.ceil((to - from) / 192)
      for (let i = 0; i < n; i++) pier(from + (to - from) * i / n, 66, 24)
      block((from + to) / 2, to - from, 16, 0, 24, '#9e7259')
      block((from + to) / 2, to - from, 12, 24, 32, '#485c53')
      block((from + to) / 2, to - from, 18, 56, 5, '#7b8878')
    }
    if (gate === undefined) return rails(start, end)
    rails(start, gate - 110)
    rails(gate + 110, end)
    for (const s of [-1, 1]) {
      pier(gate + s * 108, 156, 46)
      pier(gate + s * 195, 102, 32)
      block(gate + s * 152, 64, 24, 50, 48, '#765447')
    }
    block(gate, 288, 48, 142, 54, '#904b36')
    block(gate, 318, 70, 196, 12, '#384e52')
    block(gate, 296, 50, 208, 9, '#60736d')
    const sign = document.createElement('canvas')
    sign.width = 384
    sign.height = 84
    const ctx = sign.getContext('2d')!
    ctx.font = 'bold 66px "Songti SC",serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#ffe7a7'
    ctx.fillText('镜 湖 校 园', 192, 66)
    const face = new THREE.Mesh(new THREE.PlaneGeometry(230, 50),
      new THREE.MeshBasicMaterial({ map: texture(sign), transparent: true, depthWrite: false }))
    face.position.set(alongX ? gate : at - 25, 169, alongX ? at + 25 : gate)
    if (!alongX) face.rotation.y = -Math.PI / 2
    group.add(face)
  }
  const entrance = (id: 'south' | 'west') => city.gates.find(g => g.id === id)!.threshold
  side(true, north, left, right)
  side(true, south, left, right, entrance('south')[0])
  side(false, left, north, south, entrance('west')[1])
  side(false, right, north, south)
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(), blocks.length)
  blocks.forEach(({ x, z, y, w, d, h, color }, i) => {
    mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(w, h, d).setPosition(x, y + h / 2, z))
    mesh.setColorAt(i, new THREE.Color(color))
  })
  mesh.castShadow = mesh.receiveShadow = true
  group.add(mesh)
  return group
}

export function cityScene(city: CityLayout, theme: MapTheme, seed: number) {
  const { x0, z0, w, h, canvas, lots, props, trees, neighborhoods, lights } = district(city, seed)
  const group = new THREE.Group()
  const buildings = cityBuildings(lots, outskirts(x0, z0, w, h, seed)), streets = cityProps(props, lights)
  group.add(buildings.group, streets.group, boundary(city), ...neighborhoods.map(n => n.group))
  const paving = new THREE.Mesh(new THREE.PlaneGeometry(w, h), pixelMaterial(
    new THREE.MeshPhongMaterial({ map: texture(canvas), alphaTest: 0.5, specular: 0x000000 })))
  paving.rotation.x = -Math.PI / 2
  paving.position.set(x0 + w / 2, 2, z0 + h / 2)
  paving.receiveShadow = true
  paving.layers.set(REFLECTION_SKIP)
  group.add(paving)
  // Continue the street grid under the distant haze on very wide / portrait views.
  const tile = document.createElement('canvas')
  tile.width = tile.height = BLOCK / PIXEL
  tile.getContext('2d')!.drawImage(canvas, 0, 0)
  const distantMap = texture(tile)
  distantMap.wrapS = distantMap.wrapT = THREE.RepeatWrapping
  distantMap.repeat.set(56, 56)
  const distant = new THREE.Mesh(new THREE.PlaneGeometry(BLOCK * 56, BLOCK * 56),
    new THREE.MeshLambertMaterial({ map: distantMap }))
  distant.rotation.x = -Math.PI / 2
  distant.position.set(x0, -5, z0)
  distant.layers.set(REFLECTION_SKIP)
  group.add(distant)

  // Street trees use the same pixel art as campus and rotate in three instanced batches.
  const matrix = new THREE.Object3D()
  const rows = [0, 1, 2].map(variant => {
    const points = trees.filter((_, i) => i % 3 === variant)
    const image = treeCanvas(8, variant, false, seed + 93, theme.flora)
    const width = image.width * PIXEL, height = image.height * PIXEL
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(width, height).translate(0, height / 2, 0),
      pixelMaterial(new THREE.MeshLambertMaterial({ map: texture(image), alphaTest: 0.5 })), points.length)
    mesh.castShadow = true
    group.add(mesh)
    return { points, mesh }
  })
  return {
    group,
    setTilt({ yaw, pitch }: Tilt) {
      matrix.rotation.set(-pitch, yaw, 0, 'YXZ')
      for (const { points, mesh } of rows) {
        points.forEach(([x, z], i) => {
          matrix.position.set(x, 2, z)
          matrix.updateMatrix()
          mesh.setMatrixAt(i, matrix.matrix)
        })
        mesh.instanceMatrix.needsUpdate = true
      }
    },
    setNight(level: number) {
      for (const n of neighborhoods) n.setNight(level)
      buildings.setNight(level)
      streets.setNight(level)
    },
  }
}
