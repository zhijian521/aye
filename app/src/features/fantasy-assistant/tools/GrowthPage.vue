<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CharacterStore } from '../../../contracts/characters'
import { SegmentedControl, SelectField, SurfacePanel, TextField } from '../../../ui'
import ToolHeading from './ToolHeading.vue'
import { calculateGrowth, growthCalculator, GrowthInputError, growthOptions } from './growth'

import GrowthPlan from './GrowthPlan.vue'
import ToolSection from './ToolSection.vue'

defineProps<{ title: string; back: () => void; characterStore?: CharacterStore }>()
const modes = [
    { value: 'single', label: '单项计算' },
    { value: 'budget', label: '综合计算' },
]
const mode = ref('single')
const categories = [
    {
        value: 'role',
        label: '人物',
        items: [
            ['role', '等级经验'],
            ['role-exp', '经验换算等级'],
            ['dan', '乾元丹'],
            ['fruit', '潜能果兑换'],
            ['transfer', '转门派'],
        ],
    },
    {
        value: 'skill',
        label: '技能',
        items: [
            ['school', '师门技能'],
            ['life', '辅助技能'],
        ],
    },
    {
        value: 'training',
        label: '修炼',
        items: [
            ['cultivation', '人物修炼'],
            ['pet-cultivation', '召唤兽修炼'],
        ],
    },
    { value: 'pet', label: '召唤兽', items: [['pet-level', '召唤兽升级']] },
] as const
const subtypeLabels: Readonly<Record<string, string>> = {
    life: '辅助技能',
    cultivation: '修炼类型',
    transfer: '飞升阶段',
}
const categoryOptions = categories.map(({ value, label }) => ({ value, label }))
const projectHints: Readonly<Record<string, readonly [string, string]>> = {
    role: ['0 到 175 级', '从当前升到目标'],
    'role-exp': ['当前等级 + 手上经验', '逐级扣减后的落点'],
    dan: ['最多 9 颗', '单颗代价累加'],
    fruit: ['最多 200 颗', '只算新增那几颗'],
    transfer: ['60 到 175 级', '经验封顶 10 亿'],
    school: ['单项 0 到 180 级', '经验与梦幻币'],
    life: ['21 项，上限各自不同', '含帮贡消耗'],
    cultivation: ['攻击等四类 25、猎术 20', '帮贡与等级取目标级'],
    'pet-cultivation': ['0 到 25 级', '按 100 环估算'],
    'pet-level': ['1 到 180 级', '含月华露用量'],
}
const stages = [
    { value: 'nofly', label: '未飞升' },
    { value: 'fly', label: '已飞升' },
]
const defaults: Readonly<Record<string, string[]>> = {
    'role-exp': ['100', '100000'],
    fruit: ['0', '50'],
    transfer: ['129', '0', '0'],
}
const planOpened = ref(false)
function chooseMode(value: string) {
    mode.value = value
    if (value === 'budget') planOpened.value = true
}
const category = ref<(typeof categories)[number]['value']>('role')
const projects = computed(() =>
    categories.find(({ value }) => value === category.value)!.items.map(([value, label]) => ({ value, label })),
)
const projectChoices = ref<Partial<Record<typeof category.value, string>>>({})
const project = computed(() => projectChoices.value[category.value] ?? projects.value[0].value)
const projectName = computed(() => projects.value.find(({ value }) => value === project.value)?.label)
const subtypes = computed(() =>
    project.value === 'transfer' ? stages : growthOptions.filter(({ value }) => value.startsWith(`${project.value}-`)),
)
const subtypeChoices = ref<Record<string, string>>({})
const subtype = computed({
    get: () => subtypeChoices.value[project.value] ?? subtypes.value[0]?.value ?? '',
    set: (value: string) => {
        subtypeChoices.value[project.value] = value
    },
})
const hasSubtype = computed(() => Object.hasOwn(subtypeLabels, project.value))
const selected = computed(() => (hasSubtype.value && project.value !== 'transfer' ? subtype.value : project.value))
const ascended = computed(() => project.value === 'transfer' && subtype.value === 'fly')
const calculator = computed(() => growthCalculator(selected.value, ascended.value))
const fields = computed(() => calculator.value.fields)
const inputHint = computed(() =>
    project.value === 'transfer'
        ? `${fields.value[0].min} 到 ${fields.value[0].max} 级`
        : projectHints[project.value][0],
)
const drafts = ref<Record<string, string[]>>({})
const values = computed(
    () =>
        drafts.value[selected.value] ??
        defaults[selected.value] ??
        fields.value.map((field, index) => String(index ? field.max : field.min)),
)
const format = new Intl.NumberFormat('zh-CN')

function chooseProject(id: string) {
    if (projects.value.some(({ value }) => value === id)) projectChoices.value[category.value] = id
}

function chooseCategory(value: string) {
    const next = categories.find((option) => option.value === value)
    if (!next || category.value === value) return
    category.value = next.value
}

function setValue(index: number, value: string) {
    const next = [...values.value]
    next[index] = value
    drafts.value[selected.value] = next
}

const outcome = computed(() => {
    try {
        return { result: calculateGrowth(calculator.value, values.value) }
    } catch (error) {
        if (error instanceof GrowthInputError) return { fieldError: error }
        return { error: '无法计算。' }
    }
})
</script>

<template>
    <div class="growth-page">
        <ToolHeading :title="title" :back="back">
            <template #actions
                ><SegmentedControl
                    :model-value="mode"
                    label="计算方式"
                    :options="modes"
                    @update:model-value="chooseMode"
            /></template>
        </ToolHeading>
        <div v-if="planOpened" v-show="mode === 'budget'">
            <GrowthPlan :store="characterStore" />
        </div>
        <div v-show="mode === 'single'" class="growth-single">
            <SurfacePanel class="growth-directory" variant="raised">
                <div class="growth-picker">
                    <span aria-hidden="true">计算类别</span>
                    <SegmentedControl
                        :model-value="category"
                        label="计算类别"
                        :options="categoryOptions"
                        @update:model-value="chooseCategory"
                    />
                </div>
                <div class="growth-picker">
                    <span aria-hidden="true">计算项目</span>
                    <SegmentedControl
                        :model-value="project"
                        label="计算项目"
                        :options="projects"
                        @update:model-value="chooseProject"
                    />
                </div>
            </SurfacePanel>
            <div class="growth-layout">
                <ToolSection class="growth-card" :title="projectName ?? ''" :hint="inputHint" variant="raised">
                    <div class="growth-inputs">
                        <SelectField
                            v-if="hasSubtype"
                            v-model="subtype"
                            :label="subtypeLabels[project]"
                            :options="subtypes"
                        />
                        <TextField
                            v-for="(field, index) in fields"
                            :key="`${selected}:${field.label}`"
                            :model-value="values[index] ?? ''"
                            :label="field.label"
                            :error="outcome.fieldError?.index === index ? outcome.fieldError.message : undefined"
                            inputmode="numeric"
                            @update:model-value="setValue(index, $event)"
                        />
                    </div>
                </ToolSection>
                <ToolSection
                    title="计算结果"
                    :hint="projectHints[project][1]"
                    variant="raised"
                    class="growth-card growth-results"
                    aria-live="polite"
                >
                    <p v-if="outcome.error" role="alert">{{ outcome.error }}</p>
                    <template v-else-if="outcome.result">
                        <dl class="growth-amounts">
                            <div v-for="[label, value] in outcome.result.slice(0, 2)" :key="label">
                                <dt>{{ label }}</dt>
                                <dd>{{ typeof value === 'number' ? format.format(value) : value }}</dd>
                            </div>
                        </dl>
                        <dl v-if="outcome.result.length > 2" class="growth-readings">
                            <template v-for="[label, value] in outcome.result.slice(2)" :key="label">
                                <dt>{{ label }}</dt>
                                <dd>{{ typeof value === 'number' ? format.format(value) : value }}</dd>
                            </template>
                        </dl>
                    </template>
                    <p v-else>请修正输入。</p>
                </ToolSection>
            </div>
        </div>
    </div>
</template>

<style scoped>
.growth-single {
    display: grid;
    gap: 12px;
}
.growth-page {
    display: grid;
    gap: var(--zj-page-gap);
    container: growth / inline-size;
}
.growth-directory {
    display: grid;
    justify-items: start;
    gap: var(--zj-space-md);
}
.growth-picker {
    display: grid;
    justify-items: start;
    gap: 4px 12px;
    min-inline-size: 0;
    max-inline-size: 100%;
    align-items: center;
}
.growth-picker > span {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.growth-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    align-items: stretch;
}
.growth-card :is(p, dl, dd) {
    margin: 0;
}
.growth-card [role='alert'] {
    color: var(--zj-ink);
}
.growth-inputs {
    display: grid;
    gap: 6px;
}
.growth-inputs :deep(.zj-field) {
    grid-template-columns: minmax(0, 1fr) min(48%, 10rem);
    gap: 3px 12px;
    align-items: center;
}
.growth-inputs :deep(.zj-field-message) {
    grid-column: 1 / -1;
}
.growth-card :deep(input.zj-field-control) {
    min-width: 0;
    min-block-size: 32px;
    text-align: center;
    font-variant-numeric: tabular-nums;
}
.growth-amounts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr));
    gap: 8px;
}
.growth-amounts > div {
    display: grid;
    gap: 3px;
    padding: 8px 10px;
    border-radius: var(--mh-tool-radius, var(--zj-radius));
    background: var(--mh-tool-highlight, color-mix(in srgb, var(--zj-ink) 7%, transparent));
}
.growth-amounts dt,
.growth-readings dt {
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-muted);
}
.growth-amounts dd {
    font-size: 20px;
    line-height: 1.25;
}
.growth-results dd {
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.growth-readings {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
    gap: 4px 8px;
}
.growth-readings dd {
    text-align: end;
}
@container growth (min-width: 600px) {
    .growth-picker {
        grid-template-columns: 56px minmax(0, 1fr);
    }
    .growth-layout {
        grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr);
    }
}
</style>
