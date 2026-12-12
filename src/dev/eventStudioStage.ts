import { SLOT_MINUTES } from '../shared/simContracts'
import { hobbyActions, hobbyEquipment } from '../shared/hobbies'
import { hobbyStation } from '../shared/studentPlaces'
import { campusStudents } from '../campusBridge'
import { CampusRoutes, type CampusLocale, type CampusTopology, type Point, type WalkSample } from '../campusRoutes'
import type { EventDefinition } from '../events/types'
import { campusProps, createTownMap, type MapDocument, type ResidentEntry } from '../renderer'
import { roomRect } from '../renderer/grid'
import { poseOf } from '../renderer/hd2d/villagerPose'
import type { CampusWeather } from '../shared/protocol'
import { previewBubble } from './studioBubble'
import { stageControls } from './studioStageControls'

type Definition = EventDefinition<any>
type Prop = CampusLocale['props'][number]
interface Target { locale: CampusLocale; at: Point; prop?: Prop; station?: ReturnType<typeof hobbyStation> }
interface Student extends ResidentEntry { dorm: string; sample?: WalkSample }

const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])
const interpolate = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

export function createStudioStage(host: HTMLElement, campusMap: MapDocument, topology: CampusTopology) {
  if (campusMap.id !== topology.map_id || campusMap.content_hash !== topology.map_hash) {
    throw new Error('校园地图与步行路线版本不一致')
  }
  const routes = new CampusRoutes(topology)
  const profiles = campusStudents(routes)
  const students: Student[] = profiles.map(profile => ({
    dorm: profile.dorm, locale: profile.locale, member: {
      id: profile.id, name: profile.name, appearance: { look: profile.look }, at: profile.position, verb: '',
    },
  }))
  let actor = students[0]
  const plaza = routes.locales.get('outdoor_plaza_01')!
  actor.locale = plaza.id
  actor.member.at = arrival(plaza)
  const listeners = new AbortController()
  const { signal } = listeners
  const ui = stageControls(host, profiles, signal)
  const map = createTownMap(campusMap, ui.mapHost)
  const propPositions = new Map(campusProps(campusMap).map(p => [p.id, [p.x, p.y] as Point]))
  const roomBounds = new Map(campusMap.layout.spaces.map(space => [space.id, roomRect(space)]))
  let loaded = false
  let active: Definition | undefined
  let triggerMode = 'instant'
  let minutes = 750
  let weather: CampusWeather = 'clear'
  let walk = 0
  let sequence = 0
  const peerOrigins = new Map<Student, { locale: string; at: Point; sample?: WalkSample }>()

  function arrival(locale: CampusLocale): Point {
    const node = routes.nodes.get(locale.arrival_node)!
    return [node.x, node.y]
  }

  function resolveTarget(event: Definition): Target | undefined {
    const scope = event.scope
    const eligible = topology.locales.filter(locale => scope.kind === 'global' || scope.locales.some(rule =>
      rule.endsWith('*') ? locale.id.startsWith(rule.slice(0, -1)) : locale.id === rule))
    // Prefer this student's dorm for dorm-wide events, otherwise keep their current locale if eligible.
    const dormOnly = scope.kind === 'locales' && scope.locales.every(rule => rule.startsWith('home_'))
    const priority = (locale: CampusLocale) =>
      dormOnly && locale.id === actor.dorm ? 2 :
        locale.id === actor.locale ? 1 : 0
    eligible.sort((a, b) => priority(b) - priority(a))
    const anchors = [event.visual.propAnchor, ...(scope.kind === 'locales' ? scope.props ?? [] : [])]
    for (const anchor of anchors) {
      if (!anchor) continue
      for (const locale of eligible) {
        const prop = locale.props.find(p => p.id === anchor) ?? locale.props.find(p =>
          [p.id, p.name, p.definition].some(field => field.includes(anchor)))
        // The renderer maps this layout point to the arranged model's seat, bed or standing position.
        const at = prop && propPositions.get(prop.id)
        if (prop && at) return { locale, at, prop }
      }
    }
    let locale = eligible[0]
    if (!locale) return
    if (event.id === 'practice_hobby' || event.id === 'hobby_together') {
      const station = hobbyStation(locale.id, locale.bounds)
      if (station) return { locale, at: station.places[0].position, station }
    }
    // Movement events have a runtime destination parameter. Use another real campus stop for that example.
    if (event.id === 'move_to' || event.id === 'resume_move') {
      locale = actor.locale === plaza.id ? routes.locales.get('indoor_library')! : plaza
    }
    // Clear the furniture interaction spot before arranging a conversation or a group.
    const meeting = event.category === 'group' || event.category === 'social' || scope.requireOtherAgent
    const stay = locale.id === actor.locale && !meeting
    return { locale, at: stay ? [...actor.member.at] : arrival(locale) }
  }

  function focus() {
    map.watch(actor.member.id, () => ui.press('camera', ''))
    ui.press('camera', 'focus')
  }

  function status(state: string, target?: Target) {
    const locale = routes.locales.get(actor.locale)
    const station = target?.station
    ui.showStatus(state, actor.member.name, locale?.name ?? actor.locale,
      station?.hobby ?? (active && poseOf(active.visual.verb)),
      station ? hobbyEquipment[station.hobby] : target?.prop?.name, station?.id ?? target?.prop?.id)
  }

  function clearScene() {
    clearInterval(walk)
    walk = 0
    for (const student of students) {
      student.member.faceToward = undefined
      student.member.seatPropId = undefined
      student.member.thought = undefined
      student.member.verb = ''
    }
    for (const [peer, origin] of peerOrigins) {
      if (peer === actor) continue
      peer.locale = origin.locale
      peer.member.at = origin.at
      peer.sample = origin.sample
    }
    peerOrigins.clear()
  }

  function placePeers(event: Definition, target: Target) {
    const groupSize = target.locale.indoor ? 2 : 3
    const count = event.category === 'group' ? groupSize : event.category === 'social' || event.scope.requireOtherAgent ? 1 : 0
    const peers = students.filter(student => student !== actor).slice(0, count)
    const offsets: Point[] = [[104, 12], [-108, 22], [24, -95]]
    const box = roomBounds.get(target.locale.id)
    for (const [i, peer] of peers.entries()) {
      peerOrigins.set(peer, { locale: peer.locale, at: peer.member.at, sample: peer.sample })
      const [dx, dy] = offsets[i]
      const x = target.at[0] + dx, y = target.at[1] + dy
      peer.locale = target.locale.id
      peer.sample = undefined
      const place = target.station?.places[i + 1]
      if (place) {
        peer.member.at = place.position
        peer.member.seatPropId = place.id
        peer.member.verb = actor.member.verb
        peer.member.faceToward = target.at
        continue
      }
      peer.member.at = box ? [
        Math.max(box.x + 35, Math.min(box.x1 - 35, x)), Math.max(box.y + 22, Math.min(box.y1 - 22, y)),
      ] : [x, y]
      peer.member.faceToward = target.at
    }
    actor.member.faceToward = peers[0]?.member.at
    return peers
  }

  function trigger(event: Definition, target: Target) {
    actor.sample = undefined
    actor.locale = target.locale.id
    actor.member.at = target.at
    actor.member.seatPropId = target.station?.places[0].id
    actor.member.verb = target.station ? hobbyActions[target.station.hobby] : event.visual.verb
    const peers = placePeers(event, target)
    const text = previewBubble(event, {
      agentId: actor.member.id, agentName: actor.member.name, locale: actor.locale, weather,
      tick: Math.floor(minutes / SLOT_MINUTES), nearbyAgentIds: peers.map(peer => peer.member.id),
      availablePropIds: target.locale.props.map(prop => prop.id),
      localeName: id => routes.locales.get(id)?.name ?? id,
      travelSlots: (from, to) => topology.slots_10min[from]?.[to],
    })
    actor.member.thought = text ? { sim_minutes: ++sequence, text, line: text } : undefined
    map.update(students, true)
    status('触发中', target)
  }

  function walkTo(event: Definition, target: Target) {
    const startLocale = routes.locales.get(actor.locale)!
    const start: Point = [...actor.member.at]
    if (startLocale.id === target.locale.id && distance(start, target.at) < 1) {
      trigger(event, target)
      return
    }
    const from = actor.sample ?? startLocale.arrival_node
    const sameRoom = !actor.sample && startLocale.id === target.locale.id
    const legs = sameRoom ? [] : routes.plan(from, target.locale.arrival_node)
    if (!legs) {
      status('路线不可达', target)
      return
    }
    // Connect the prop to the graph at both ends. An interrupted walk resumes at its edge fraction.
    const entry = sameRoom ? start : actor.sample?.position ?? arrival(startLocale)
    const exit = sameRoom ? start : arrival(target.locale)
    const departMs = distance(start, entry) * 3
    const routeMs = legs.reduce((sum, leg) => sum + Math.abs(leg.end - leg.start) * leg.edge.minutes, 0) * 290
    const approachMs = distance(exit, target.at) * 3
    const started = performance.now()
    function step() {
      const elapsed = performance.now() - started
      if (elapsed < departMs) {
        actor.member.at = interpolate(start, entry, elapsed / departMs)
      } else if (elapsed < departMs + routeMs) {
        const sample = routes.sample(legs!, (elapsed - departMs) / 290)
        if (sample) {
          actor.sample = sample
          actor.locale = sample.locale
          actor.member.at = sample.position
        }
      } else if (elapsed < departMs + routeMs + approachMs) {
        actor.sample = undefined
        actor.locale = target.locale.id
        actor.member.at = interpolate(exit, target.at, (elapsed - departMs - routeMs) / approachMs)
      } else {
        clearInterval(walk)
        walk = 0
        trigger(event, target)
        return
      }
      map.update(students)
      status('步行中', target)
    }
    walk = window.setInterval(step, 90)
    step()
  }

  function preview(event: Definition) {
    active = event
    if (!loaded || signal.aborted) return
    clearScene()
    const target = resolveTarget(event)
    if (!target) {
      map.update(students)
      status('请选择地点')
      return
    }
    map.setSelected(actor.member.id)
    if (triggerMode === 'walk') {
      walkTo(event, target)
    } else {
      trigger(event, target)
    }
    focus()
  }

  function selectStudent(id: string) {
    const index = students.findIndex(student => student.member.id === id)
    if (index < 0) return
    actor = students[index]
    ui.selectStudent(profiles[index])
    if (active) preview(active)
    else if (loaded) {
      map.setSelected(id)
      focus()
      status('待预览')
    }
  }
  ui.select.addEventListener('change', () => selectStudent(ui.select.value), { signal })
  map.onVillagerClick = selectStudent
  ui.controls.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-value]')
    const group = button?.closest<HTMLElement>('[data-group]')?.dataset.group
    const value = button?.dataset.value
    if (!group || !value) return
    ui.press(group, value)
    if (group === 'mode') {
      triggerMode = value
      if (walk && triggerMode === 'instant' && active) preview(active)
    } else if (group === 'camera') {
      if (value === 'focus') focus()
      else if (value === 'street' || value === 'overhead') {
        map.cameraPreset(value)
        ui.press(group, value)
      }
    } else {
      if (group === 'time') minutes = Number(value)
      if (group === 'weather') weather = value as CampusWeather
      map.setScenery(minutes, weather)
    }
  }, { signal })

  function fitControls() {
    const rect = ui.mapHost.getBoundingClientRect()
    const top = Math.max(0, ui.controls.getBoundingClientRect().bottom - rect.top) + 10
    const bottom = Math.max(0, rect.bottom - ui.status.getBoundingClientRect().top) + 10
    map.setViewInsets({ top: Math.min(rect.height * .36, top), bottom: Math.min(rect.height * .2, bottom),
      left: 12, right: 12 })
  }
  const resize = new ResizeObserver(fitControls)
  resize.observe(ui.mapHost)
  resize.observe(ui.controls)
  resize.observe(ui.status)
  const ready = map.ready.then(() => {
    if (signal.aborted) return
    loaded = true
    ui.loading.hidden = true
    fitControls()
    map.setScenery(minutes, weather)
    map.update(students, true)
    if (active) preview(active)
    else selectStudent(actor.member.id)
  }).catch((error: unknown) => {
    if (!signal.aborted) ui.loading.textContent = '校园预览载入失败 · ' + (error instanceof Error ? error.message : String(error))
    throw error
  })
  return { ready, preview, dispose() {
    if (signal.aborted) return
    listeners.abort()
    clearInterval(walk)
    resize.disconnect()
    map.dispose()
  } }
}
