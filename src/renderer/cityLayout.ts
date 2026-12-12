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
  districts: CityDistrict[]
}
export const ROAD_RADIUS = 102
export const SIDEWALK = 96
export const CITY_BLOCK = 1440

// These identifiers and thresholds belong to the scenery only. They are deliberately
// independent of real destinations, which require a new signed map and travel costs.
export const districtNames = {
  plaza: '镜湖里',
  market: '南门食集',
  park: '栖霞公园',
  courts: '邻里球场',
  offices: '云帆中心',
  homes: '梧桐公寓',
} as const
export type DistrictId = keyof typeof districtNames

/** Local coordinates relative to the centre of the residential block. One
 * address per lobby, independent of render order, floors and occupants. */
export const apartmentEntrances = [
  { id: 'wutong_01', name: '梧桐公寓 1 号楼', x: -243, z: -216 },
  { id: 'wutong_02', name: '梧桐公寓 2 号楼', x: 243, z: -96 },
] as const

export interface CityDistrict {
  id: DistrictId
  x: number
  z: number
  width: number
  depth: number
  entrances: { side: 'north' | 'south' | 'east' | 'west'; x: number; z: number }[]
}

function districts(xs: number[], zs: number[]): CityDistrict[] {
  const result: CityDistrict[] = []
  const pad = ROAD_RADIUS + SIDEWALK
  function plot(id: DistrictId, x0: number, x1: number, z0: number, z1: number,
    ...sides: CityDistrict['entrances'][number]['side'][]) {
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2
    const width = x1 - x0 - 2 * pad, depth = z1 - z0 - 2 * pad
    const entrances = sides.map(side => ({
      side, x: x + (side === 'east' ? width / 2 : side === 'west' ? -width / 2 : 0),
      z: z + (side === 'south' ? depth / 2 : side === 'north' ? -depth / 2 : 0),
    }))
    result.push({ id, x, z, width, depth, entrances })
  }
  const west = xs[0], east = xs.at(-1)!, south = zs.at(-1)!
  plot('plaza', xs[1], xs[2], south, south + CITY_BLOCK, 'south', 'east')
  plot('market', xs[2], xs[3], south, south + CITY_BLOCK, 'north', 'south')
  plot('park', west - CITY_BLOCK, west, zs[0], zs[1], 'south', 'east')
  plot('courts', west - CITY_BLOCK, west, zs[1], zs[2], 'east', 'south')
  plot('offices', xs[2], xs[3], zs[0] - CITY_BLOCK, zs[0], 'south')
  plot('homes', east, east + CITY_BLOCK, zs[0], zs[1], 'south', 'west')
  return result
}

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
    xStreets, zStreets, grounds, districts: districts(xStreets, zStreets),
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
