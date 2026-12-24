<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useId } from 'vue'
import type { CharacterDraft, CharacterStore } from '../../../contracts/characters'
import { profileLabel } from '../characters/roster'
import { Button, Dialog, Disclosure, InlineNotice, SelectField, SurfacePanel, TextField } from '../../../ui'
import { PlusIcon, ResetIcon, TrashIcon } from '../../../ui/icons'
import { growthOptions } from './growth'
import { newPlan, planGroups, planLine, summarizePlan } from './growth-plan'
import ToolSection from './ToolSection.vue'

const { store } = defineProps<{ store?: CharacterStore }>()
const roster = shallowRef<CharacterDraft[]>([])
const member = ref('')
const draft = ref<ReturnType<typeof newPlan>>()
const drafts = new Map<string, ReturnType<typeof newPlan>>()
const skill = ref('')
const resetOpen = ref(false)
const loading = ref(false)
const error = ref('')
const fieldMessageId = useId()
const ownedExpMessageId = useId()
const rowMessageId = (key: string) => `${fieldMessageId}-${encodeURIComponent(key)}`
const layout = computed(() => draft.value && summarizePlan(draft.value.lines, draft.value.ownedExp))
const amounts = computed(() => layout.value?.totals.filter(({ kind }) => kind === 'sum') ?? [])
const roleBelowRequirement = computed(() => {
    const role = layout.value?.rows.find(({ line }) => line.key === 'role')
    return (
        role &&
        !role.error &&
        layout.value?.totals.some(({ key, value }) => key === 'roleLevel' && value > Number(role.line.to))
    )
})
const skills = computed(() =>
    growthOptions.filter(
        ({ value }) => value.startsWith('life-') && !draft.value?.lines.some(({ option }) => option === value),
    ),
)
const groups = computed(() => {
    const rows = layout.value?.rows ?? []
    return [
        ...planGroups.map((name) => ({
            id: name as string,
            name: name as string,
            rows: rows.filter(({ line }) => line.group === name && !line.removable),
            remove: false,
        })),
        ...rows
            .filter(({ line }) => line.removable)
            .map((row) => ({ id: row.line.key, name: row.line.name, rows: [row], remove: true })),
    ].filter(({ rows }) => rows.length)
})
const format = new Intl.NumberFormat('zh-CN')

function choose(id: string) {
    const role = roster.value.find((one) => one.id === id)
    if (!role) return
    if (member.value && draft.value) drafts.set(member.value, draft.value)
    member.value = id
    draft.value = drafts.get(id) ?? newPlan(role)
    skill.value = ''
}

async function loadRoster() {
    if (!store || loading.value) return
    loading.value = true
    error.value = ''
    try {
        roster.value = (await store.list()).map(({ draft }) => draft)
        if (roster.value.length) choose(roster.value[0].id)
    } catch {
        error.value = '无法读取角色档案。'
    } finally {
        loading.value = false
    }
}

function reset() {
    const role = roster.value.find(({ id }) => id === member.value)
    if (role) draft.value = newPlan(role)
    skill.value = ''
    resetOpen.value = false
}

function addSkill() {
    const item = skills.value.find(({ value }) => value === skill.value)
    if (!item || !draft.value) return
    draft.value.lines.push(planLine(item.value, '辅助', item.label, item.value, undefined, true))
    skill.value = ''
}

function removeSkill(id: string) {
    if (draft.value) draft.value.lines = draft.value.lines.filter(({ key }) => key !== id)
}

onMounted(loadRoster)
</script>

<template>
    <SurfacePanel v-if="loading" variant="raised" role="status" class="plan-note">正在读取角色档案…</SurfacePanel>
    <SurfacePanel v-else-if="error" variant="raised" role="alert" class="plan-actions"
        ><span>{{ error }}</span
        ><Button size="sm" @click="loadRoster">重试</Button></SurfacePanel
    >
    <SurfacePanel v-else-if="!draft || !layout" variant="raised" class="plan-note"
        >先在角色页添加角色，即可带入养成数据。</SurfacePanel
    >
    <div v-else class="plan">
        <SurfacePanel variant="raised" class="plan-toolbar">
            <div class="plan-actions plan-controls">
                <SelectField
                    :model-value="member"
                    label="计算角色"
                    :options="roster.map((role) => ({ value: role.id, label: profileLabel(role, roster) }))"
                    @update:model-value="choose"
                />
                <TextField
                    v-model="draft.ownedExp"
                    label="现有经验（点）"
                    inputmode="numeric"
                    :aria-invalid="layout.invalidOwned || undefined"
                    :aria-describedby="layout.invalidOwned ? ownedExpMessageId : undefined"
                />
                <Button size="sm" aria-label="恢复所选角色档案的当前等级" @click="resetOpen = true"
                    ><template #icon><ResetIcon class="zj-icon" aria-hidden="true" /></template>重置</Button
                >
            </div>
            <p v-if="layout.invalidOwned" :id="ownedExpMessageId" class="plan-note plan-error">
                现有经验需为有效的非负整数
            </p>
        </SurfacePanel>
        <ToolSection title="总消耗" variant="raised" aria-live="polite">
            <InlineNotice v-if="layout.skipped" tone="warning" role="status">
                {{ layout.skipped }} 个项目的输入无效，以下只汇总有效项目。
            </InlineNotice>
            <p v-if="!layout.totals.length" class="plan-note">{{ layout.skipped ? '有效项目暂无消耗' : '暂无消耗' }}</p>
            <template v-else>
                <dl v-if="amounts.length" class="plan-amounts">
                    <div v-for="item in amounts" :key="item.key">
                        <dt>{{ item.label }}</dt>
                        <dd>{{ format.format(item.value) }}</dd>
                        <small
                            v-if="
                                item.key === 'experience' &&
                                layout.remainingExp !== undefined &&
                                Number(draft.ownedExp) > 0
                            "
                        >
                            还需 {{ format.format(layout.remainingExp) }} 点
                        </small>
                    </div>
                </dl>
                <p v-if="roleBelowRequirement" class="plan-note">计划人物等级尚未达到修炼要求。</p>
                <Disclosure summary="消耗明细">
                    <div class="plan-breakdown">
                        <section v-for="item in layout.totals" :key="item.key" class="plan-resource">
                            <h3>
                                {{ item.label }}
                                <span>{{ item.kind === 'max' ? '最高要求 ' : '' }}{{ format.format(item.value) }}</span>
                            </h3>
                            <dl>
                                <template v-for="source in item.sources" :key="source.line.key">
                                    <dt>{{ source.line.name }} {{ source.line.from }} → {{ source.line.to }}</dt>
                                    <dd>{{ format.format(source.value) }}</dd>
                                </template>
                            </dl>
                        </section>
                    </div>
                    <p v-if="layout.totals.some(({ key }) => key === 'dew')" class="plan-note">
                        月华露为召唤兽升级的替代途径。
                    </p>
                    <p v-if="layout.totals.some(({ key }) => key === 'rounds')" class="plan-note">
                        宠修按每项每 100 环 760 经验估算。
                    </p>
                    <p class="plan-note">剧情技能、育兽术暂不计入。</p>
                </Disclosure>
            </template>
        </ToolSection>
        <div class="plan-groups">
            <ToolSection v-for="group in groups" :key="group.id" :title="group.name" variant="raised">
                <template v-if="group.remove" #actions>
                    <Button
                        size="sm"
                        variant="ghost"
                        :aria-label="`删除${group.name}计算卡片`"
                        @click="removeSkill(group.id)"
                        ><TrashIcon class="zj-icon" aria-hidden="true"
                    /></Button>
                </template>
                <div class="plan-columns plan-note" aria-hidden="true">
                    <span>项目</span><span>当前</span><span>目标</span>
                </div>
                <div
                    v-for="{ line, error: issue, invalidFrom, invalidTo } in group.rows"
                    :key="line.key"
                    class="plan-item"
                >
                    <div class="plan-columns">
                        <span>{{ line.name }} <small v-if="!line.recorded" class="plan-note">未记录</small></span>
                        <TextField
                            v-model="line.from"
                            :label="`${line.name}当前`"
                            inputmode="numeric"
                            :aria-invalid="invalidFrom || undefined"
                            :aria-describedby="invalidFrom ? rowMessageId(line.key) : undefined"
                        />
                        <TextField
                            v-model="line.to"
                            :label="`${line.name}目标`"
                            inputmode="numeric"
                            :aria-invalid="invalidTo || undefined"
                            :aria-describedby="invalidTo ? rowMessageId(line.key) : undefined"
                        />
                    </div>
                    <p v-if="issue" :id="rowMessageId(line.key)" class="plan-note plan-error">{{ issue }}</p>
                </div>
            </ToolSection>
            <SurfacePanel v-if="skills.length" variant="raised" class="plan-actions plan-controls plan-add">
                <SelectField v-model="skill" :options="skills" placeholder="选择辅助技能" label="新增辅助技能计算" />
                <Button size="sm" :disabled="!skill" @click="addSkill"
                    ><template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template>新增</Button
                >
            </SurfacePanel>
        </div>
    </div>
    <Dialog
        v-model:open="resetOpen"
        size="sm"
        title="重置当前角色的试算？"
        description="等级和经验将恢复为角色档案值，新增的辅助技能将移除。"
    >
        <template #footer
            ><Button @click="resetOpen = false">取消</Button
            ><Button variant="primary" @click="reset">重置</Button></template
        >
    </Dialog>
</template>

<style scoped>
.plan,
.plan-groups {
    display: grid;
    gap: 12px;
}
.plan-groups {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr));
    align-items: start;
}
.plan-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px 12px;
}
.plan-toolbar {
    display: grid;
    gap: var(--zj-space-md);
}
.plan-add {
    align-self: start;
}
.plan-controls {
    --plan-control-size: max(36px, var(--zj-control-height));
}
.plan-controls > :deep(.zj-field) {
    flex: none;
    inline-size: min(100%, 11rem);
    min-inline-size: 0;
}
.plan-controls :deep(.zj-field-control),
.plan-controls :deep(.zj-button) {
    block-size: var(--plan-control-size);
    min-block-size: var(--plan-control-size);
}
.plan-note {
    margin: 0;
    color: var(--mh-tool-muted, var(--zj-muted));
    font-size: var(--zj-text-caption, 12px);
}
.plan-error {
    color: var(--zj-danger, var(--zj-status-danger-ink));
}
.plan-columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr) repeat(2, minmax(0, 68px));
    gap: 8px;
    align-items: center;
}
.plan-columns :deep(.zj-field-label) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
}
.plan-columns :deep(input) {
    text-align: end;
    font-variant-numeric: tabular-nums;
}
.plan-item {
    display: grid;
    gap: 4px;
}
.plan-amounts,
.plan-breakdown {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 148px), 1fr));
    gap: 8px;
    margin: 0;
}
.plan-amounts > div {
    padding: 8px 10px;
    border-radius: var(--mh-tool-radius, var(--zj-radius));
    background: var(--mh-tool-highlight, color-mix(in srgb, var(--zj-ink) 7%, transparent));
}
.plan-amounts dt,
.plan-amounts small,
.plan-resource dt {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.plan-amounts dd {
    font-size: 20px;
}
.plan dd,
.plan h3 {
    margin: 0;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
}
.plan-breakdown {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
    margin-block: 4px 8px;
}
.plan-resource {
    min-inline-size: 0;
    padding-block: 8px;
    border-block-start: 1px solid var(--zj-border);
}
.plan-resource h3,
.plan-resource dl {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    gap: 4px 8px;
    font-size: var(--zj-text-control, 13px);
}
.plan-resource dl {
    margin: 6px 0 0;
}
</style>
