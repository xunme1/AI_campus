// Small line icons share the campus viewer's rounded strokes.
const paths = {
  studio: '<path d="M3 7c3.5-.7 6.3.2 9 2.5 2.7-2.3 5.5-3.2 9-2.5v12c-3.7-.6-6.6.3-9 2-2.4-1.7-5.3-2.6-9-2zM12 10v10m-.5-13c.1-3 1.7-4.6 5-5-.1 2.8-1.8 4.5-5 5Zm0 .2C10.9 5 9 3.9 6.7 4.1c.6 2.1 2.2 3.3 4.8 3.1Z"/>',
  book: '<path d="M3 4.8c3.6-.8 6.3 0 9 2 2.7-2 5.4-2.8 9-2v14c-3.6-.7-6.5.1-9 2-2.5-1.9-5.4-2.7-9-2zM12 7v14"/>',
  back: '<path d="m9 6-6 6 6 6m-5-6h11a5 5 0 0 1 5 5v2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  layers: '<path d="m2.5 8 9.5-5 9.5 5-9.5 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  leaf: '<path d="M5 18c-3-7 1-14 15-14 0 13-6 18-13 14M4 21l10-11"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 6.5v5.8l3.8 2.3"/>',
  chat: '<path d="M3 4h15v11H9l-5 4v-4H3zM9 18h7l4 3v-3h1V8M7 8h7m-7 3h4"/>',
  group: '<circle cx="10" cy="8" r="3"/><path d="M3 20v-2a7 7 0 0 1 14 0v2M16 5a3 3 0 0 1 0 6m2 3c2 1 3 3 3 5"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 21v-1.5a7.5 7.5 0 0 1 15 0V21"/>',
  moon: '<path d="M20.5 13.4A8.7 8.7 0 0 1 10.6 3.1a8.8 8.8 0 1 0 9.9 10.3Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  cloud: '<path d="M6 18a4 4 0 0 1-.4-8 6.2 6.2 0 0 1 12-1A4.5 4.5 0 1 1 18 18Z"/>',
  rain: '<path d="M5 14a4 4 0 0 1 0-8 5.5 5.5 0 0 1 10.5-.3A4.2 4.2 0 1 1 18 14M8 16l-1.5 3m6.5-3-1.5 3m6.5-3-1.5 3"/>',
  snow: '<path d="M12 2v20M3.4 7l17.2 10M3.4 17 20.6 7M9 4l3 3 3-3m-6 16 3-3 3 3M4 10l4-1-1-4m10 14-1-4 4-1M4 14l4 1-1 4m10-14-1 4 4 1"/>',
  street: '<path d="m3 20 7-9h4l7 9M4 4h4v9m12-9h-4v9M12 14v2m0 2v3"/>',
  focus: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/><circle cx="12" cy="12" r="3"/>',
  walk: '<circle cx="14" cy="4" r="2"/><path d="m7 12 2-4 4-1 3 5 3 1m-7-4-2 6 4 3 1 4m-5-7-1 4-3 3"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-13h-7z"/>',
  mouse: '<rect x="6" y="2" width="12" height="20" rx="6"/><path d="M12 3v6"/>',
  live: '<rect x="2" y="4" width="20" height="14" rx="2"/><path d="m10 8 5 3-5 3zM8 21h8m-4-3v3"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  save: '<path d="M4 3h13l4 4v14H3V3zM7 3v6h10V3M7 21v-8h10v8"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  code: '<path d="m7 6-5 6 5 6m10-12 5 6-5 6m-4-15-3 18"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  spark: '<path d="m10 4 2.2 5.8L18 12l-5.8 2.2L10 20l-2.2-5.8L2 12l5.8-2.2zM19 2v5m-2.5-2.5h5"/>',
  coffee: '<path d="M3 8h13v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6zM16 9h2a3 3 0 1 1 0 6h-2M3 22h16M7 3v2m4-3v3"/>',
  meal: '<path d="M3 12h18a9 9 0 0 1-18 0Zm2 10h14M8 4c-2 2 2 3 0 5m5-7c-2 2 2 4 0 6m5-4c-2 2 2 3 0 5"/>',
  note: '<path d="M4 3h16v18H4zM7 7h10m-10 4h6m-6 4h8"/>',
} as const
export type StudioIcon = keyof typeof paths

export function studioIcon(name: StudioIcon, size = 18) {
  return `<svg class="studio-icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
}
