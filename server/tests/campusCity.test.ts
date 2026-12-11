import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { MapDocument } from '../../src/shared/mapDocument'
import { campusCity } from '../../src/renderer/cityLayout'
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
