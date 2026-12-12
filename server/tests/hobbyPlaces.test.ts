import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CampusRoutes, type CampusTopology } from '../../src/campusRoutes'
import { campusEventRegistry } from '../../src/events'
import { campusProps } from '../../src/renderer/campusProps'
import { PIXEL } from '../../src/renderer/grid'
import { arrange } from '../../src/renderer/hd2d/propArrange'
import { buildOf } from '../../src/renderer/hd2d/propBuilds'
import { Kit } from '../../src/renderer/hd2d/propKit'
import { posed, poseOf } from '../../src/renderer/hd2d/villagerPose'
import { hobbyActions, hobbyByDorm } from '../../src/shared/hobbies'
import type { MapDocument } from '../../src/shared/mapDocument'
import { hobbyStation, settleStudents } from '../../src/shared/studentPlaces'
import { campusStudents } from '../../src/shared/students'

const topology: CampusTopology = JSON.parse(readFileSync(new URL('../../public/campus_topology.json', import.meta.url), 'utf8'))
const graph = new CampusRoutes(topology)

test('six hobby stations fit the signed map without moving existing beds, desks or supplies', () => {
  const doc: MapDocument = JSON.parse(readFileSync(new URL('../../public/campus_map.json', import.meta.url), 'utf8'))
  const before = structuredClone(doc)
  const props = campusProps(doc)
  assert.deepEqual(doc, before)
  assert.equal(props.length, doc.layout.props.length + 6)
  for (const dorm of Object.keys(hobbyByDorm)) {
    const { bounds, props: original } = graph.locales.get(dorm)!
    assert.ok(bounds)
    const station = hobbyStation(dorm, bounds)!
    const wall = 2 * PIXEL
    const room = { x0: bounds.x + wall, y0: bounds.y + wall, walls: [],
      x1: bounds.x + bounds.width - wall, y1: bounds.y + bounds.height - wall }
    const furniture = [...original, station].map(({ id }) => {
      const prop = props.find(p => p.id === id)!
      const k = new Kit()
      buildOf(prop.definition, true)!(k, 0)
      if (id === station.id) {
        for (const mesh of [k.top, k.side, ...k.always.values(), ...k.night.values()]) {
          const geometry = mesh.build()
          geometry.computeBoundingBox()
          const { min, max } = geometry.boundingBox!
          assert.ok(min.x >= -k.foot.hw && max.x <= k.foot.hw, id)
          assert.ok(min.z >= -k.foot.hd && max.z <= k.foot.hd, id)
          geometry.dispose()
        }
      }
      return { id, x: prop.x, y: prop.y, wall: k.wall, foot: k.foot, use: k.use }
    })
    const old = arrange(room, furniture.slice(0, -1))
    const placed = arrange(room, furniture)
    const { x, y, turn, box } = placed.get(station.id)!
    const [dx, dy] = furniture.at(-1)!.use!.at
    assert.equal(turn, 0)
    assert.deepEqual([x + dx, y + dy], station.places[0].position)
    assert.ok(box.x0 >= room.x0 && box.x1 <= room.x1 && box.y0 >= room.y0 && box.y1 <= room.y1)
    for (const [id, previous] of old) {
      assert.deepEqual(placed.get(id), previous, id)
      const b = previous.box
      assert.ok(box.x0 >= b.x1 || box.x1 <= b.x0 || box.y0 >= b.y1 || box.y1 <= b.y0, id)
    }
    for (const { position: [sx, sy] } of station.places) {
      assert.ok(sx > room.x0 && sx < room.x1 && sy > room.y0 && sy < room.y1)
      for (const { box: b } of placed.values())
        assert.ok(sx < b.x0 || sx > b.x1 || sy < b.y0 || sy > b.y1, dorm)
    }
  }
})

test('practice and invitations reserve two stable places, animate the correct hobby and release walkers', () => {
  assert.equal(poseOf('等待陈子谦赴约'), 'stand')
  assert.equal(poseOf('尚未到达约定地点'), 'stand')
  for (const [dorm, hobby] of Object.entries(hobbyByDorm)) {
    const roster = campusStudents(graph)
    const owner = roster.find(s => s.dorm === dorm)!
    const guest = roster.find(s => s.dorm !== dorm)!
    const { places } = hobbyStation(dorm, graph.locales.get(dorm)!.bounds)!
    owner.locale = guest.locale = dorm
    settleStudents(graph, [owner], () => campusEventRegistry.get('practice_hobby'))
    assert.deepEqual(owner.position, places[0].position)
    delete owner.seatPropId
    owner.appointmentId = guest.appointmentId = 'hobby'
    for (const pair of [[guest, owner], [owner, guest]]) {
      settleStudents(graph, pair, () => campusEventRegistry.get('hobby_together'))
      assert.deepEqual([owner, guest].map(p => ({ id: p.seatPropId, position: p.position })), places)
    }
    assert.equal(poseOf(hobbyActions[hobby]), hobby)
    assert.notDeepEqual(posed(hobby, 0).front, posed(hobby, 1).front)
    guest.destination = guest.dorm
    settleStudents(graph, [owner, guest], () => campusEventRegistry.get('hobby_together'))
    assert.equal(guest.seatPropId, undefined)
    assert.equal(owner.seatPropId, places[0].id)
  }
})
