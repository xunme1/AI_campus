import * as THREE from 'three'
import { Mesher } from './mesher'
import type { StreetLight } from './cityProps'

type Sign = {
  x: number; z: number; y: number; w: number; h: number
  text: string; background: string; ink: string; yaw: number
}
type Piece = { matrix: THREE.Matrix4; color: THREE.Color; daytime?: THREE.Color }
export type Finish = string | { daytime: string; night: string }
type Point = [number, number, number]

/** All local measurements use the map grid. The origin is the middle of the block
 * at pavement level. One batch per block lets the camera cull remote details. */
export class DistrictBuilder {
  private readonly boxes: Piece[][] = [[], []]
  private readonly rounds = new Mesher()
  private readonly signs: Sign[] = []
  private readonly paint = new Map<string, THREE.Color>()
  private readonly axis = new THREE.Vector3(0, 1, 0)

  constructor(readonly ground: CanvasRenderingContext2D, readonly tree: (x: number, z: number) => void,
    private readonly addLight: (light: StreetLight) => void) {}

  /** Use the street lamps' night-only falloff texture in the same draw call. */
  pool(x: number, z: number, rx: number, rz = rx, color: Point = [0.24, 0.126, 0.038]) {
    this.addLight({ x, z, rx, rz, color })
  }

  private tint(color: string) {
    const cached = this.paint.get(color)
    if (cached) return cached
    const value = new THREE.Color(color.replace(/^\*/, ''))
    this.paint.set(color, value)
    return value
  }

  /** Prefix a colour with * for windows, lanterns and light strips. */
  box(x: number, z: number, base: number, w: number, d: number, h: number,
    color: Finish, yaw = 0, pitch = 0, roll = 0) {
    const matrix = new THREE.Matrix4()
    if (yaw || pitch || roll) matrix.makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'))
    matrix.scale(new THREE.Vector3(w, h, d)).setPosition(x, base + h / 2, z)
    if (typeof color === 'string') this.boxes[+color.startsWith('*')].push({ matrix, color: this.tint(color) })
    else this.boxes[1].push({ matrix, color: this.tint(color.night), daytime: this.tint(color.daytime) })
  }

  beam(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number,
    thickness: number, color: string) {
    const direction = new THREE.Vector3(x2 - x1, y2 - y1, z2 - z1)
    const distance = direction.length()
    if (!distance) return
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2),
      new THREE.Quaternion().setFromUnitVectors(this.axis, direction.normalize()),
      new THREE.Vector3(thickness, distance, thickness))
    this.boxes[+color.startsWith('*')].push({ matrix, color: this.tint(color) })
  }

  cylinder(x: number, z: number, base: number, top: number, bottom: number,
    height: number, color: string, sides = 12) {
    const group = +color.startsWith('*')
    const tint = this.tint(color).toArray() as Point
    const face = (p: Point[], n: Point) => this.rounds.quad(p, n, [[0,0],[1,0],[1,1],[0,1]],
      group, [tint, tint, tint, tint])
    const sector = 2 * Math.PI / sides
    const vertex = (i: number, r: number, y: number): Point =>
      [x + Math.cos(i * sector) * r, y, z + Math.sin(i * sector) * r]
    const y = base + height
    for (let i = 0; i < sides; i++) {
      const a = vertex(i, bottom, base), b = vertex(i + 1, bottom, base)
      const c = vertex(i + 1, top, y), d = vertex(i, top, y)
      const angle = (i + 0.5) * sector
      const normal = new THREE.Vector3(height * Math.cos(angle),
        (bottom - top) * Math.cos(sector / 2), height * Math.sin(angle)).normalize().toArray() as Point
      face(bottom ? [a, b, c, d] : [c, d, a, b], normal)
      // The two coincident middle vertices turn the quad into a cap triangle.
      if (top) face([[x, y, z], d, d, c], [0, 1, 0])
      if (bottom) face([[x, base, z], a, a, b], [0, -1, 0])
    }
  }

  sign(x: number, z: number, centerY: number, width: number, height: number, text: string,
    background: string, ink: string, yaw = 0) {
    this.signs.push({ x, z, y: centerY, w: width, h: height, text, background, ink, yaw })
  }

  /** A single mipmapped atlas per block, including signs that face side streets. */
  private signMesh() {
    const atlas = document.createElement('canvas')
    const cols = 4, width = 320, height = 96
    atlas.width = width * cols
    atlas.height = height * Math.ceil(this.signs.length / cols)
    const ctx = atlas.getContext('2d')!, faces = new Mesher()
    this.signs.forEach(({ x, z, y, w, h, text, background, ink, yaw }, i) => {
      const u = i % cols * width, v = Math.floor(i / cols) * height
      ctx.fillStyle = background
      ctx.fillRect(u, v, width, height)
      ctx.fillStyle = ink
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = 'bold 70px "PingFang SC","Microsoft YaHei",sans-serif'
      const stretch = width * h / (height * w)
      ctx.save()
      ctx.translate(u + width / 2, v + height / 2 + 3)
      ctx.scale(stretch, 1)
      ctx.fillText(text, 0, 0, (width - 24) / stretch)
      ctx.restore()
      const c = Math.cos(yaw), s = Math.sin(yaw)
      const point = (a: number, b: number): Point => [x + c * a, y + b, z - s * a]
      const l = (u + 4) / atlas.width, r = (u + width - 4) / atlas.width
      const t = 1 - (v + 3) / atlas.height, bottom = 1 - (v + height - 3) / atlas.height
      faces.quad([point(-w/2,-h/2), point(w/2,-h/2), point(w/2,h/2), point(-w/2,h/2)],
        [s, 0, c], [[l,bottom],[r,bottom],[r,t],[l,t]], 0)
    })
    const map = new THREE.CanvasTexture(atlas)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 4
    return new THREE.Mesh(faces.build(), new THREE.MeshBasicMaterial({ map }))
  }

  build() {
    const group = new THREE.Group()
    const lights = new THREE.MeshBasicMaterial()
    const surfaces = new THREE.MeshLambertMaterial()
    let updateGlass: ((amount: number) => void) | undefined
    this.boxes.forEach((parts, i) => {
      if (!parts.length) return
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), i ? lights : surfaces, parts.length)
      parts.forEach(({ matrix, color }, j) => {
        mesh.setMatrixAt(j, matrix)
        mesh.setColorAt(j, color)
      })
      mesh.castShadow = mesh.receiveShadow = !i
      group.add(mesh)
      const windows = parts.flatMap(({ color, daytime }, index) => daytime ? [{ color, daytime, index }] : [])
      if (windows.length) {
        const tint = new THREE.Color()
        updateGlass = amount => {
          for (const { color, daytime, index } of windows)
            mesh.setColorAt(index, tint.copy(daytime).lerp(color, amount))
          mesh.instanceColor!.needsUpdate = true
        }
        updateGlass(0)
      }
    })
    const roundLights = new THREE.MeshBasicMaterial({ vertexColors: true })
    const geometry = this.rounds.build()
    if (geometry.index?.count) {
      const mesh = new THREE.Mesh(geometry, [new THREE.MeshLambertMaterial({ vertexColors: true }), roundLights])
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    }
    if (this.signs.length) group.add(this.signMesh())
    let previous = -1
    return {
      group,
      setNight(amount: number) {
        if (amount === previous) return
        previous = amount
        updateGlass?.(amount)
        lights.color.setScalar(0.86 + amount * 0.72)
        roundLights.color.copy(lights.color)
      },
    }
  }
}
