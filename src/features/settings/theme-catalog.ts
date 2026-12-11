// The number is for display; the ID is the stored preference.
export const palettes = [
  { no: '01', id: 'stone', mode: 'light' },
  { no: '02', id: 'seal', mode: 'light' },
  { no: '03', id: 'letterpress', mode: 'light' },
  { no: '04', id: 'atlas', mode: 'light' },
  { no: '05', id: 'kintsugi', mode: 'light' },
  { no: '06', id: 'nacre', mode: 'dark' },
  { no: '07', id: 'sodium', mode: 'dark' },
  { no: '08', id: 'melon', mode: 'dark' },
] as const satisfies readonly {
  no: string; id: string; mode: 'light' | 'dark'
}[]

export type ThemeId = typeof palettes[number]['id']
export const defaultTheme = palettes[0].id

export function findPalette(value: unknown) { return palettes.find(theme => theme.id === value) }
