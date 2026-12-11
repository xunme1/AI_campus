import type { Atlas } from 'town-shared/mapDocument'

/** Visual extensions of existing paths. Keep them out of the signed walking graph until
 * the simulation supports travelling off campus. All coordinates are world units. */
export interface CampusGate {
  id: 'south' | 'west'
  nodeId: string
  path: [number, number]
  threshold: [number, number]
  crossing: [number, number]
}

export interface CityLayout {
  xStreets: number[]
  zStreets: number[]
  grounds: { left: number; right: number; north: number; south: number }
  gates: CampusGate[]
}
export const ROAD_RADIUS = 102
export const SIDEWALK = 96

export function campusCity(atlas: Atlas): CityLayout {
  const { width, height } = atlas.canvas
  const entrance = (id: string) => {
    const node = atlas.nodes.find(n => n.id === id)
    if (!node) throw new Error('校园路口不存在 ' + id)
    return node
  }
  const south = entrance('junction_38'), west = entrance('junction_12')
  const xStreets = [-108, 1248, south.x, 4128, width + 108]
  const zStreets = [-36, west.y, 2844, Math.ceil(height / 12) * 12]
  const inset = ROAD_RADIUS + SIDEWALK
  const grounds = {
    left: xStreets[0] + inset, right: xStreets.at(-1)! - inset,
    north: zStreets[0] + inset, south: zStreets.at(-1)! - inset,
  }
  return {
    xStreets, zStreets, grounds,
    gates: [
      { id: 'south', nodeId: south.id, path: [south.x, south.y], threshold: [south.x, grounds.south],
        crossing: [south.x, zStreets.at(-1)!] },
      { id: 'west', nodeId: west.id, path: [west.x, west.y], threshold: [grounds.left, west.y],
        crossing: [xStreets[0], west.y] },
    ],
  }
}

export function clearOfStreets(city: CityLayout, x: number, z: number) {
  const { left, right, north, south } = city.grounds
  return x > left + 24 && x < right - 24 && z > north + 24 && z < south - 24 &&
    !city.gates.some(({ path, threshold }) =>
      Math.abs(x - (path[0] + threshold[0]) / 2) < Math.abs(path[0] - threshold[0]) / 2 + 114 &&
      Math.abs(z - (path[1] + threshold[1]) / 2) < Math.abs(path[1] - threshold[1]) / 2 + 114)
}
