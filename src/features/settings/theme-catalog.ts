// The number is for display; the ID is the stored preference.
export const palettes = [
  { no: '01', id: 'stone', label: '原岩灰', description: '默认 · 经典灰阶与浮雕', mode: 'light' },
  { no: '02', id: 'seal', label: '宣纸朱印', description: '宣白 / 炭墨 / 印泥', mode: 'light' },
  { no: '03', id: 'letterpress', label: '活版铅字', description: '铅灰 / 黑版 / 洋红', mode: 'light' },
  { no: '04', id: 'atlas', label: '航海图志', description: '羊皮纸 / 海松 / 铜绿', mode: 'light' },
  { no: '05', id: 'kintsugi', label: '雨青金缮', description: '雨青 / 铁蓝 / 金缮', mode: 'light' },
  { no: '06', id: 'nacre', label: '黑漆螺钿', description: '漆黑 / 贝紫 / 孔雀青', mode: 'dark' },
  { no: '07', id: 'sodium', label: '黑曜钠灯', description: '沥青 / 碳黑 / 钠灯黄', mode: 'dark' },
  { no: '08', id: 'melon', label: '午夜西瓜', description: '酒红 / 瓜瓤 / 青柠', mode: 'dark' },
] as const satisfies readonly {
  no: string; id: string; label: string; description: string; mode: 'light' | 'dark'
}[]

export type ThemeId = typeof palettes[number]['id']
export const defaultTheme = palettes[0].id

export function findPalette(value: unknown) { return palettes.find(theme => theme.id === value) }
