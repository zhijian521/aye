export interface MapRule {
  name: string
  aliases: string[]
  maxX?: number
  maxY?: number
  noCoord?: boolean
}

export const maps: MapRule[] = [
  {"name": "傲来国","aliases": ["傲莱国"],"maxX": 223,"maxY": 151},
  {"name": "宝象国","aliases": [],"maxX": 160,"maxY": 120},
  {"name": "北俱芦洲","aliases": ["北俱芦州"],"maxX": 228,"maxY": 170},
  {"name": "波月洞","aliases": [],"maxX": 95,"maxY": 144},
  {"name": "长寿村","aliases": [],"maxX": 160,"maxY": 210},
  {"name": "大唐境外","aliases": [],"maxX": 640,"maxY": 120},
  {"name": "地狱迷宫三层","aliases": [],"maxX": 120,"maxY": 90},
  {"name": "海底迷宫一层","aliases": [],"maxX": 64,"maxY": 48,"noCoord": true},
  {"name": "花果山","aliases": [],"maxX": 160,"maxY": 120},
  {"name": "江南野外","aliases": [],"maxX": 160,"maxY": 120},
  {"name": "建邺城","aliases": ["建业城", "建邺"],"maxX": 287,"maxY": 144},
  {"name": "女儿村","aliases": [],"maxX": 127,"maxY": 144},
  {"name": "女娲神迹","aliases": [],"maxX": 192,"maxY": 144},
  {"name": "普陀山","aliases": [],"maxX": 96,"maxY": 72},
  {"name": "麒麟山","aliases": [],"maxX": 191,"maxY": 142},
  {"name": "天宫","aliases": [],"maxX": 253,"maxY": 168},
  {"name": "碗子山","aliases": [],"maxX": 95,"maxY": 192},
  {"name": "五庄观","aliases": [],"maxX": 100,"maxY": 75},
  {"name": "西梁女国","aliases": [],"maxX": 164,"maxY": 124},
  {"name": "朱紫国","aliases": [],"maxX": 192,"maxY": 120},
  {"name": "大唐国境","aliases": []},
  {"name": "长寿郊外","aliases": []},
  {"name": "蓬莱仙岛","aliases": []},
  {"name": "柳林坡","aliases": []},
  {"name": "比丘国","aliases": []},
  {"name": "龙宫","aliases": []}
]
