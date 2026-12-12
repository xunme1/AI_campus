import { TICKS_PER_DAY, type PauseRequest, type PauseTarget, type WorldMeta } from '../src/shared/simContracts'

type Clock = Pick<WorldMeta, 'day' | 'tickInDay'>

export function pauseReached(target: PauseTarget, current: Clock) {
  if (target.kind === 'clock') return Date.now() >= target.deadlineMs
  return current.day > target.day || (current.day === target.day && current.tickInDay >= target.tickInDay)
}

/** Convert relative limits once, against the authoritative clock. Speed changes,
 * reconnects and manual pauses don't move the resulting target. */
export function pauseTarget(request: PauseRequest, current: Clock): PauseTarget | undefined {
  if (!request || typeof request !== 'object') throw new Error('请选择自动暂停方式。')
  switch (request.kind) {
    case 'clear': return undefined
    case 'duration': {
      if (!Number.isSafeInteger(request.ticks) || request.ticks <= 0) throw new Error('校园时长至少为 10 分钟。')
      const at = current.tickInDay + request.ticks
      if (!Number.isSafeInteger(at)) throw new Error('校园时长过长。')
      return pauseTarget({ kind: 'campus', day: current.day + Math.floor(at / TICKS_PER_DAY),
        tickInDay: at % TICKS_PER_DAY }, current)
    }
    case 'campus': {
      const { day, tickInDay } = request
      if (!Number.isSafeInteger(day) || day < 1 || !Number.isSafeInteger(tickInDay) ||
          tickInDay < 0 || tickInDay >= TICKS_PER_DAY || !Number.isSafeInteger(day * TICKS_PER_DAY + tickInDay)) {
        throw new Error('请填写有效的校园天数和时刻。')
      }
      if (pauseReached(request, current)) throw new Error('暂停时刻必须晚于当前校园时间。')
      return { kind: 'campus', day, tickInDay }
    }
    case 'clock': {
      const deadlineMs = Date.now() + request.minutes * 60_000
      if (!Number.isSafeInteger(request.minutes) || request.minutes < 1 || !Number.isFinite(new Date(deadlineMs).getTime())) {
        throw new Error('请填写有效的现实分钟数，至少 1 分钟。')
      }
      return { kind: 'clock', deadlineMs }
    }
    default: throw new Error('无法识别自动暂停方式。')
  }
}
