import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { MapDocument } from '../../src/shared/mapDocument'
import { apartmentEntrances, campusCity, CITY_BLOCK, districtNames, ROAD_RADIUS, SIDEWALK } from '../../src/renderer/cityLayout'
import { pxIndex } from '../../src/renderer/grid'
import { groundOf } from '../../src/renderer/pixel/terrain'
import { village } from '../../src/renderer/themes/village'

test('city keeps the signed campus, lake and clear walking approaches to both gates', () => {
  const doc: MapDocument = JSON.parse(readFileSync(new URL('../../public/campus_map.json', import.meta.url), 'utf8'))
  const original = structuredClone(doc)
  const city = campusCity(doc.layout)
  const ground = groundOf(doc.layout, village, undefined, city)
  assert.deepEqual(doc, original)
  assert.equal(ground.wet[pxIndex(1032, 3072, ground.width)], 1, 'mirror lake')
  assert.equal(ground.wet[pxIndex(0, 0, ground.width)], 0, 'former coast')
  assert.deepEqual(city.gates.map(gate => gate.id).sort(), ['south', 'west'])
  for (const { nodeId, path, threshold, crossing } of city.gates) {
    const node = doc.layout.nodes.find(n => n.id === nodeId)
    assert.ok(node && node.kind === 'junction')
    assert.deepEqual(path, [node.x, node.y])
    assert.ok(city.xStreets.includes(crossing[0]) && city.zStreets.includes(crossing[1]))
    for (const [x, z] of [path, threshold, crossing]) {
      const i = pxIndex(x, z, ground.width)
      assert.equal(ground.wet[i], 0)
      assert.equal(ground.open[i], 0, 'do not seed trees on street approaches')
    }
  }
})

test('neighborhood blocks fit outside campus and leave the ring road and sidewalks clear', () => {
  const doc: MapDocument = JSON.parse(readFileSync(new URL('../../public/campus_map.json', import.meta.url), 'utf8'))
  const { districts, grounds, xStreets, zStreets } = campusCity(doc.layout)
  const pad = ROAD_RADIUS + SIDEWALK
  const streets = (axis: number[]) => [axis[0] - CITY_BLOCK, ...axis, axis.at(-1)! + CITY_BLOCK]
  const xs = streets(xStreets), zs = streets(zStreets)
  assert.deepEqual(districts.map(p => p.id).sort(), Object.keys(districtNames).sort())
  for (const [index, p] of districts.entries()) {
    const left = p.x - p.width / 2, right = p.x + p.width / 2
    const north = p.z - p.depth / 2, south = p.z + p.depth / 2
    assert.ok(p.width > 0 && p.depth > 0 && p.entrances.length > 0)
    assert.ok(left >= grounds.right + pad * 2 || right <= grounds.left - pad * 2 ||
      north >= grounds.south + pad * 2 || south <= grounds.north - pad * 2, p.id)
    assert.ok(xs.includes(left - pad) && xs.includes(right + pad), p.id)
    assert.ok(zs.includes(north - pad) && zs.includes(south + pad), p.id)
    for (const { x, z, side } of p.entrances) {
      const boundary = { west: x === left, east: x === right, north: z === north, south: z === south }
      assert.ok(boundary[side] && x >= left && x <= right && z >= north && z <= south)
    }
    for (const other of districts.slice(0, index)) {
      assert.ok(Math.abs(p.x - other.x) >= (p.width + other.width) / 2 + 2 * pad ||
        Math.abs(p.z - other.z) >= (p.depth + other.depth) / 2 + 2 * pad, p.id + ' / ' + other.id)
    }
  }
})

test('the apartment lobbies have stable distinct addresses outside the simulation network', () => {
  const doc: MapDocument = JSON.parse(readFileSync(new URL('../../public/campus_map.json', import.meta.url), 'utf8'))
  const city = campusCity(doc.layout)
  const homes = city.districts.find(p => p.id === 'homes')!
  assert.deepEqual(apartmentEntrances.map(e => e.id), ['wutong_01', 'wutong_02'])
  assert.equal(new Set(apartmentEntrances.map(e => [e.x, e.z].join('/'))).size, 2)
  for (const e of apartmentEntrances) {
    assert.ok(Math.abs(e.x) < homes.width / 2 && Math.abs(e.z) < homes.depth / 2)
    assert.ok(homes.x + e.x > city.grounds.right)
    assert.ok(!doc.layout.nodes.some(n => n.id === e.id))
    assert.ok(!doc.layout.spaces.some(s => s.id === e.id))
  }
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const shortcuts = Array.from(html.matchAll(/data-district="([^"]+)"/g), m => m[1])
  assert.deepEqual(shortcuts.sort(), city.districts.map(p => p.id).sort())
})
