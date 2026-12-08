import { customEvents } from './catalog/custom'
import { EventRegistry } from './registry'
import { basicEvents } from './catalog/basic'
import { campusEvents } from './catalog/campus'
import { socialEvents } from './catalog/social'

/** 默认全局校园事件注册表：启动即加载所有基础、场景与社交事件 */
export function createCampusEventRegistry(): EventRegistry {
  return new EventRegistry()
    .registerAll(basicEvents)
    .registerAll(campusEvents)
    .registerAll(socialEvents)
    .registerAll(customEvents)
}

export const campusEventRegistry = createCampusEventRegistry()

export * from './types'
export * from './registry'
export { basicEvents, campusEvents, socialEvents, customEvents }
