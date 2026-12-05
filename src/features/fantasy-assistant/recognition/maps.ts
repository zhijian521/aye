export interface MapRule {
  name: string
  aliases: string[]
  maxX?: number
  maxY?: number
  noCoord?: boolean
  image?: string
}

export const maps: MapRule[] = [
  {"name": "傲来国","aliases": ["傲莱国"],"maxX": 223,"maxY": 151,"image": "aolaiguo.webp"},
  {"name": "宝象国","aliases": [],"maxX": 160,"maxY": 120,"image": "baoxiangguo.webp"},
  {"name": "北俱芦洲","aliases": ["北俱芦州"],"maxX": 228,"maxY": 170,"image": "beijuluzhou.webp"},
  {"name": "波月洞","aliases": [],"maxX": 95,"maxY": 144,"image": "boyuedong.webp"},
  {"name": "长寿村","aliases": [],"maxX": 160,"maxY": 210,"image": "changshoucun.webp"},
  {"name": "大唐境外","aliases": [],"maxX": 640,"maxY": 120,"image": "datangjingwai.webp"},
  {"name": "地狱迷宫三层","aliases": [],"maxX": 120,"maxY": 90,"image": "diyumigong3.webp"},
  {"name": "海底迷宫一层","aliases": [],"maxX": 64,"maxY": 48,"noCoord": true,"image": "haidimigong1.webp"},
  {"name": "花果山","aliases": [],"maxX": 160,"maxY": 120,"image": "huaguoshan.webp"},
  {"name": "江南野外","aliases": [],"maxX": 160,"maxY": 120,"image": "jiangnanyewai.webp"},
  {"name": "建邺城","aliases": ["建业城", "建邺"],"maxX": 287,"maxY": 144,"image": "jianyecheng.webp"},
  {"name": "女儿村","aliases": [],"maxX": 127,"maxY": 144,"image": "nvercun.webp"},
  {"name": "女娲神迹","aliases": [],"maxX": 192,"maxY": 144,"image": "nvwashenji.webp"},
  {"name": "普陀山","aliases": [],"maxX": 96,"maxY": 72,"image": "putuoshan.webp"},
  {"name": "麒麟山","aliases": [],"maxX": 191,"maxY": 142,"image": "qilinshan.webp"},
  {"name": "天宫","aliases": [],"maxX": 253,"maxY": 168,"image": "tiangong.webp"},
  {"name": "碗子山","aliases": [],"maxX": 95,"maxY": 192,"image": "wanzishan.webp"},
  {"name": "五庄观","aliases": [],"maxX": 100,"maxY": 75,"image": "wuzhuangguan.webp"},
  {"name": "西梁女国","aliases": [],"maxX": 164,"maxY": 124,"image": "xiliangnvgou.webp"},
  {"name": "朱紫国","aliases": [],"maxX": 192,"maxY": 120,"image": "zhuziguo.webp"},
  {"name": "大唐国境","aliases": []},
  {"name": "长寿郊外","aliases": []},
  {"name": "蓬莱仙岛","aliases": []},
  {"name": "柳林坡","aliases": []},
  {"name": "比丘国","aliases": []},
  {"name": "龙宫","aliases": []}
]
