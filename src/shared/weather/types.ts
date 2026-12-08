export const weatherLabels = {
  clear: '晴天',
  overcast: '阴天',
  light_rain: '小雨',
  rain: '中雨',
  heavy_rain: '大雨',
  thunderstorm: '雷暴',
  snow: '下雪',
} as const
export type WeatherKind = keyof typeof weatherLabels
/** 世界天气的七种类型之一 */
export function isWeatherKind(value: string | undefined): value is WeatherKind {
  return value !== undefined && Object.hasOwn(weatherLabels, value)
}
export interface WeatherPreferences {
  effects: boolean
  quality: 'low' | 'medium' | 'high'
  reduceMotion: boolean
  flash: boolean
}
export const weatherPreferencesEvent = 'campus-weather-preferences'
const QUALITIES = ['low', 'medium', 'high'] as const
/** 粒子画质；其他取值（旧的或手改的本地存储）按中 */
export function weatherQuality(value: string | undefined): WeatherPreferences['quality'] {
  return QUALITIES.find((quality) => quality === value) ?? 'medium'
}
const key = 'campus-weather-preferences-v1'
export function readWeatherPreferences(): WeatherPreferences {
  let data: Partial<WeatherPreferences> = {}
  try {
    data = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}
  } catch {
    /* 使用默认偏好 */
  }
  return {
    effects: data.effects !== false,
    quality: weatherQuality(data.quality),
    reduceMotion: data.reduceMotion === true,
    flash: data.flash === true,
  }
}
