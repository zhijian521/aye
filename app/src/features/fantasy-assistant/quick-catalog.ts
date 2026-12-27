export interface QuickCatalogItem {
    readonly id: string
    readonly name: string
    readonly image?: string
}

type CatalogRow = [id: number, name: string, file: string]

const iconUrls = import.meta.glob<string>('./item-icons/*.png', { eager: true, query: '?url', import: 'default' })

function catalog(rows: CatalogRow[]): QuickCatalogItem[] {
    return rows.map(([id, name, file]) => ({ id: `catalog-${id}`, name, image: iconUrls[`./item-icons/${file}`] }))
}

// 原版图标按清单映射；自定义物品用通用图标。
export const fixedCatalog = catalog([
    [1, '60武器', 'item-1.png'],
    [2, '70武器', 'item-2.png'],
    [3, '80武器', 'item-3.png'],
    [4, '60装备', 'item-4.png'],
    [5, '70装备', 'item-5.png'],
    [6, '80装备', 'item-6.png'],
    [7, '特赦令牌', 'item-7.png'],
    [8, '金刚石', 'item-8.png'],
    [9, '定魂珠', 'item-9.png'],
    [10, '夜明珠', 'item-10.png'],
    [11, '龙鳞', 'item-11.png'],
    [12, '避水珠', 'item-12.png'],
    [13, '金柳露', 'item-13.png'],
    [14, '超级金柳露', 'item-14.png'],
    [15, '净瓶玉露', 'item-15.png'],
    [16, '超级净瓶玉露', 'item-16.png'],
    [36, '月华露', 'item-36.png'],
    [20, '修炼果', 'item-20.png'],
    [22, '黑宝石', 'item-22.png'],
    [23, '红玛瑙', 'item-23.png'],
    [24, '太阳石', 'item-24.png'],
    [25, '月亮石', 'item-25.png'],
    [26, '舍利子', 'item-26.png'],
    [27, '光芒石', 'item-27.png'],
    [29, '星辉石', 'item-29.png'],
    [31, '精魄灵石', 'item-31.png'],
    [28, '仙露小丸子', 'item-28.png'],
    [30, '五色灵尘', 'item-30.png'],
    [17, '强化石', 'item-17.png'],
    [34, '符石', 'item-34.png'],
    [35, '符石卷轴', 'item-35.png'],
    [19, '海马', 'item-19.png'],
    [18, '摇钱树苗', 'item-18.png'],
    [21, '彩果', 'item-21.png'],
    [40, '种子', 'item-40.png'],
    [32, '乐器', 'item-32.png'],
    [33, '玫瑰', 'item-33.png'],
    [38, '金银锦盒', 'item-38.png'],
    [39, '法宝任务书', 'item-39.png'],
    [41, '储灵袋', 'item-41.png'],
])

export const variableCatalog = catalog([
    [99, '金币', 'item-99.png'],
    [100, '魔兽要诀', 'item-100.png'],
    [101, '高级魔兽要诀', 'item-101.png'],
    [102, '低级召唤兽内丹', 'item-102.png'],
    [103, '高级召唤兽内丹', 'item-103.png'],
    [104, '珍珠', 'item-104.png'],
    [105, '附魔宝珠', 'item-105.png'],
    [106, '制造指南书', 'item-106.png'],
    [107, '百炼精铁', 'item-107.png'],
    [108, '元灵晶石', 'item-108.png'],
    [109, '灵饰指南书', 'item-109.png'],
    [110, '炼妖石', 'item-110.png'],
    [111, '上古锻造图册', 'item-111.png'],
    [112, '九转金丹', 'item-112.png'],
    [113, '如意丹', 'item-113.png'],
    [114, '变身卡片', 'item-114.png'],
    [115, '钟灵石', 'item-115.png'],
    [116, '法宝', 'item-116.png'],
    [117, '鬼谷子', 'item-117.png'],
    [118, '凝玉瓶', 'item-118.png'],
    [119, '宝石盒子', 'item-119.png'],
    [120, '归墟之证', 'item-120.png'],
    [121, '美味元宵', 'item-121.png'],
    [122, '五宝盒子', 'item-122.png'],
    [200, '其他物品', 'item-200.png'],
])

const catalogByName = new Map([...fixedCatalog, ...variableCatalog].map((item) => [item.name, item]))
export function quickItemImage(name: string) {
    return catalogByName.get(name)?.image
}
