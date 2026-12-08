import { createServer } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import { TICKS_PER_DAY, type ClientToServerMsg, type ServerToClientMsg } from '../src/shared/simContracts'
import { CampusSimulationEngine } from './engine'

function parseCommand(input: string): ClientToServerMsg {
  const value: unknown = JSON.parse(input)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('命令必须是 JSON 对象')
  const cmd = value as Record<string, unknown>
  switch (cmd.type) {
    case 'pause': case 'play': case 'step_once': return { type: cmd.type }
    case 'set_speed':
      if (cmd.speed === 1 || cmd.speed === 2 || cmd.speed === 5) return { type: cmd.type, speed: cmd.speed }
      throw new Error('播放倍速可选 1、2 或 5')
    case 'set_weather':
      if (cmd.weather === 'clear' || cmd.weather === 'cloudy' || cmd.weather === 'rain' || cmd.weather === 'snow') {
        return { type: cmd.type, weather: cmd.weather }
      }
      throw new Error('无法识别这种校园天气')
    case 'reset_day':
      if (cmd.startTick === undefined) return { type: cmd.type }
      if (typeof cmd.startTick === 'number' && Number.isInteger(cmd.startTick) && cmd.startTick >= 0 && cmd.startTick < TICKS_PER_DAY) {
        return { type: cmd.type, startTick: cmd.startTick }
      }
      throw new Error('重置时的起始帧必须是 0～143 的整数')
    case 'move': case 'speak': case 'interrupt_agent': {
      if (typeof cmd.agentId !== 'string' || !cmd.agentId) throw new Error('请选择要操作的同学')
      if (cmd.type === 'speak') return { type: cmd.type, agentId: cmd.agentId }
      if (cmd.type === 'interrupt_agent') {
        if (cmd.reason !== undefined && typeof cmd.reason !== 'string') throw new Error('打断原因必须是文字')
        return { type: cmd.type, agentId: cmd.agentId, reason: cmd.reason }
      }
      if (typeof cmd.destination !== 'string' || !cmd.destination) throw new Error('请选择移动目的地')
      return { type: cmd.type, agentId: cmd.agentId, destination: cmd.destination }
    }
    default: throw new Error('无法识别这个校园内核命令')
  }
}

const port = Number(process.env.PORT ?? 8789)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 必须是合法端口号')
const startTick = process.env.START_TICK === undefined ? undefined : Number(process.env.START_TICK)
const engine = await CampusSimulationEngine.create({ startTick })
const http = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ ok: true, ...engine.meta, studentCount: engine.students.length }))
  } else {
    res.writeHead(404)
    res.end()
  }
})

const sockets = new WebSocketServer({ server: http, maxPayload: 16 * 1024 })
let firstViewer = true
sockets.on('connection', socket => {
  function send(message: ServerToClientMsg) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }
  const unsubscribe = engine.subscribe(send)
  if (firstViewer) {
    firstViewer = false
    void engine.play()
  }
  socket.on('message', async (data, binary) => {
    try {
      if (binary) throw new Error('请发送 JSON 文本命令')
      await engine.dispatch(parseCommand(data.toString()))
    } catch (error) {
      send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  })
  socket.on('error', () => socket.terminate())
  socket.once('close', unsubscribe)
})
http.listen(port, '127.0.0.1', () => {
  const address = http.address()
  if (address && typeof address !== 'string') console.log(`校园内核已就绪 ws://127.0.0.1:${address.port}`)
})

function shutdown() {
  engine.dispose()
  for (const socket of sockets.clients) socket.terminate()
  sockets.close()
  http.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
