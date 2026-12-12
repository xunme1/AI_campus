import type { MapDocument } from 'town-shared/mapDocument'
import { hobbyStation } from 'town-shared/studentPlaces'
import { OUTDOOR_SPACE, roomPoint, roomRect } from './grid'
import type { PropPlacement } from './hd2d/props'

/** Convert room-local furniture to world coordinates without changing the saved map. */
export function campusProps(doc: MapDocument): PropPlacement[] {
  const definitions = new Map(doc.topology.props.map((prop) => [prop.id, prop.definition]))
  const spaces = new Map(doc.layout.spaces.map((space) => [space.id, space.unfold]))
  const props: PropPlacement[] = doc.layout.props.map((prop) => {
    const unfold = prop.space !== OUTDOOR_SPACE && spaces.get(prop.space)
    const [x, y] = unfold ? roomPoint(unfold, prop.x, prop.y) : [prop.x, prop.y]
    return { id: prop.id, x, y, size: 72, url: '', visible: true, definition: definitions.get(prop.id) }
  })
  if (doc.id !== 'jinghu-campus') return props
  for (const space of doc.layout.spaces) {
    const { x, y, w, h } = roomRect(space)
    const station = hobbyStation(space.id, { x, y, width: w, height: h })
    if (!station || definitions.has(station.id)) continue
    const model = space.id === 'home_03' ? 'botanical' : space.id === 'home_04' ? 'badminton' : station.hobby
    props.push({ id: station.id, x: station.position[0], y: station.position[1],
      size: 96, url: '', visible: true, definition: 'campus:hobby_' + model + '@1' })
  }
  return props
}
