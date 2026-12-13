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

// Map matching from mh-toolbox-rs (see tools/chat-ocr/LICENSE).
export type GhostMap = MapRule & { maxX: number; maxY: number }
const CONFUSABLE = ['碗腕', '子孑'];

/** 把形近误读归一到组内的第一个字。幂等，对原文与清单名两边都做。 */
function canonical(text: string): string {
    let out = text;
    for (const group of CONFUSABLE) {
        const head = group[0];
        for (const ch of group.slice(1)) out = out.split(ch).join(head);
    }
    return out;
}

/**
 * 按 OCR 出来的场景名找地图。
 *
 * 四档，从严到宽，取**分数最高**的一条——不取「第一个命中的」，那等于让清单顺序
 * 决定送到哪张图：
 *
 * 1. 全等 / 别名全等 —— 绝大多数情况
 * 2. 形近字归一后全等 —— 「腕孑山」→「碗子山」，错两个字但错的是形近字
 * 3. 互相包含（短的一方至少 2 字）—— OCR 少读一个字、地名被折行截断
 *    （「建邺城」只读到「建邺」或「邺城」都算）
 * 4. 差一个字（地图名至少 2 字）—— 把「子」读成「孑」这类单处误识
 *
 * 2 字名同样走第 4 档：清单里只有「天宫」一个两字名，与它差一个字的两字串只能落到
 * 它身上；而「江南」这种差两处的，双指针在第一处放过之后立刻失败，不会被硬塞给天宫。
 *
 * **为什么敢放到「差一个字」**：20 张图两两之间至少差 2 个字（以「山」「村」「国」
 * 结尾的那几组，相同位置只有一个字重合），不存在「改一个字就变成另一张图」的组合，
 * 所以这一档不会把鬼送到隔壁地图上。新增地图时要重新核一遍这条前提。
 */
export function findGhostMap(maps: GhostMap[], text: string): GhostMap | null {
    const target = text.trim();
    if (!target) return null;

    let best: { map: GhostMap; score: number } | null = null;
    for (const map of maps) {
        const names = [map.name, ...(map.aliases ?? [])];
        const score = Math.max(...names.map((name) => scoreName(target, name)));
        if (score > (best?.score ?? 0)) best = { map, score };
    }
    return best?.map ?? null;
}

/** 分数只用来「谁更像」，绝对值没有含义；分档留出间隔，避免档内比较跨档。 */
function scoreName(target: string, name: string): number {
    if (target === name) return 1000 + name.length;
    // 形近字归一后全等，比「原文全等」低一档：能确定是它，但毕竟错了两处。
    if (canonical(target) === canonical(name)) return 900 + name.length;
    if (
        target.length >= 2 &&
        name.length >= 2 &&
        (name.includes(target) || target.includes(name))
    ) {
        // 命中的字越多越可信：「建邺」比「建」更像（后者进不来）。
        return 600 + Math.min(target.length, name.length);
    }
    if (name.length >= 2 && target.length >= 2 && differsByOne(target, name)) return 300;
    return 0;
}

/**
 * 是否恰好差一个字（替换 / 插入 / 删除）。
 *
 * 不写完整的编辑距离矩阵：只需要「差一个」这一档，双指针走一遍就够，
 * 而且顺序敏感的写法能顺手挡住「两个字错位」的假阳性。
 */
function differsByOne(a: string, b: string): boolean {
    if (Math.abs(a.length - b.length) > 1) return false;
    if (a === b) return false;
    const sameLength = a.length === b.length;
    const [short, long] = sameLength ? [a, b] : a.length < b.length ? [a, b] : [b, a];
    let i = 0;
    let j = 0;
    let skipped = false;
    while (i < short.length && j < long.length) {
        if (short[i] === long[j]) {
            i += 1;
            j += 1;
            continue;
        }
        if (skipped) return false;
        skipped = true;
        if (sameLength) {
            // 等长 = 一次替换，两边一起前进。
            i += 1;
            j += 1;
        } else {
            // 不等长 = 长串多一个字，只跳过长串这一位。
            j += 1;
        }
    }
    return true;
}
