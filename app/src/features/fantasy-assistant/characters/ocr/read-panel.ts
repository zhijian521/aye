import type { OcrEngine, OcrResult } from '../../../../contracts/ocr'
import { screenshotText } from './metric-import'
import { pet, type AssetImport } from './asset-panels'
import { equipment, isEquipment } from './equipment'
import { assistSkills, readPixels } from './image'
import { attributes, rowsOf, schoolSkills } from './panels'

export interface PanelResult extends OcrResult {
    pane?: string
    fields?: string
    unrecognized?: string[]
    item?: AssetImport
    assetPanel?: AssetImport['group']
}

export async function readPanel(
    response: OcrResult,
    file: File,
    engine: OcrEngine,
    school: string,
): Promise<PanelResult> {
    const rows = rowsOf(response.lines)
    const boxes = rows.flat()
    // 竖向的页签栏也包含其他面板标题，优先使用内容区的标志。
    const has = (label: string) => boxes.some((b) => b.text === label)
    if (
        has('召唤兽资质') ||
        has('召唤兽属性') ||
        boxes.some((b) => b.text.startsWith('参战等级')) ||
        (has('改名') && has('忠诚'))
    ) {
        return { ...response, assetPanel: 'pets', item: await pet(rows, await readPixels(file)) }
    }
    if (isEquipment(rows)) {
        const [asset, paired] = await equipment(rows, await readPixels(file), engine)
        return { ...response, assetPanel: 'equipment', item: asset && { group: 'equipment', asset, paired } }
    }
    // 大图的标题两侧可能先读到装饰字符，鼠标也可能挡住「名称」。
    const attributeBar = has('经验') && has('升级') && (has('门派') || has('气血'))
    if (
        boxes[0]?.text === '人物属性' ||
        (has('人物属性') && (has('名称') || attributeBar)) ||
        (has('名称') && has('门派') && has('帮派'))
    ) {
        return { ...response, pane: 'attrs', fields: attributes(rows, await readPixels(file)) }
    }
    if (has('角色自身修炼') || has('召唤兽控制修炼') || boxes[0]?.text === '修炼技能') {
        return {
            ...response,
            pane: 'training',
            fields: rows
                .map(
                    (row) =>
                        row
                            .map((b) => b.text)
                            .join('')
                            .split(/修炼?经验|修练经验/)[0],
                )
                .join('\n'),
        }
    }
    if (has('生活技能') || has('剧情技能') || (has('辅助技能') && !has('师门法术') && !has('师门技能'))) {
        const skills = await assistSkills(await readPixels(file), boxes, engine)
        return { ...response, ...skills, pane: 'assist', fields: skills.fields || screenshotText(response.lines) }
    }
    if (has('师门技能') || has('师门法术')) {
        const fields = schoolSkills(rows, school)
        return { ...response, pane: 'school', fields: [fields, screenshotText(response.lines)].join('\n') }
    }
    return { ...response, fields: screenshotText(response.lines) }
}
