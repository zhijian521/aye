import { computed, ref, watch } from 'vue'

import type { EditableAsset } from './assets'

export interface AssetField {
    label: string
    value: string
    group?: string
    extra?: string
}

interface DetailLine {
    raw?: string
    section?: string
    separator: string
    fields: AssetField[]
}

// 旧档案同时存在逐行文本和「属性：[ … ]」等分组。只重写被编辑的那一行。
function parseLine(raw: string): DetailLine {
    const match = /^([^:：]+?)(\s*[:：]\s*)(.*)$/.exec(raw) ?? /^([\u4e00-\u9fff]+)()([+-]\d.*)$/.exec(raw)
    if (!match) return { raw, separator: '', fields: [] }
    const [, key, separator, value] = match
    const label = key.trim()
    if (['属性', '特殊', '状态', '加点', '资质'].includes(label) && value.startsWith('[')) {
        try {
            const fields: unknown = JSON.parse(value)
            if (
                Array.isArray(fields) &&
                fields.every((row) => typeof row?.label === 'string' && typeof row?.value === 'string')
            ) {
                return { raw, section: label, separator, fields }
            }
        } catch {
            // 非结构化内容仍可通过详情原文修改。
        }
    }
    const bonus = /^(.*?)\s*\[([+-]?\d+(?:\.\d+)?%?)\]$/.exec(value)
    return { raw, separator: separator || '：', fields: [{ label, value: bonus?.[1] ?? value, extra: bonus?.[2] }] }
}

function serialize(line: DetailLine): string[] {
    if (line.raw != null) return [line.raw]
    if (!line.fields.length) return []
    if (line.section) return [line.section + line.separator + JSON.stringify(line.fields)]
    const [field] = line.fields
    return [field.label + line.separator + field.value + (field.extra ? ' [' + field.extra + ']' : '')]
}

export function useAssetFields(current: () => EditableAsset) {
    const lines = ref<DetailLine[]>([])
    const fields = computed(() => lines.value.flatMap((line) => line.fields))
    let written = ''
    watch(
        [current, () => current().details],
        ([row, text], [previous]) => {
            if (row === previous && text === written) return
            written = text
            lines.value = text ? text.split('\n').map(parseLine) : []
        },
        { immediate: true },
    )

    // 只忽略本次编辑中尚未填写或已经清空的行，保留旧档案中其他空值与附带信息。
    const pending = new WeakSet<AssetField>()

    function update(field: AssetField, patch: Partial<AssetField> | null) {
        const line = lines.value.find((line) => line.fields.includes(field))
        if (!line) return
        line.raw = undefined
        if (patch) {
            Object.assign(field, patch)
            if (field.value || field.extra) pending.delete(field)
            else pending.add(field)
        } else line.fields.splice(line.fields.indexOf(field), 1)
        written = lines.value
            .flatMap((line) => serialize({ ...line, fields: line.fields.filter((row) => !pending.has(row)) }))
            .join('\n')
        current().details = written
    }

    function append(label: string, group?: string) {
        const section = group ? '属性' : undefined
        let line = section && lines.value.find((line) => line.section === section)
        if (!line) {
            lines.value.push({ separator: '：', section, fields: [] })
            line = lines.value[lines.value.length - 1]
        }
        line.fields.push({ label, group, value: '' })
        const field = line.fields[line.fields.length - 1]
        pending.add(field)
        return field
    }

    function value(label: string) {
        return fields.value.find((field) => field.label === label)?.value ?? ''
    }

    function set(label: string, value: string) {
        const field = fields.value.find((field) => field.label === label) ?? append(label)
        update(field, { value })
    }

    return { fields, append, update, value, set }
}

export type AssetFields = ReturnType<typeof useAssetFields>
