<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { t, type MessageKey } from '../../localization'
import { ArrowRightIcon, ChartColumnIcon, CheckIcon, ListIcon, PlusIcon, RefreshIcon, SearchIcon } from '../../ui/icons'
import { Button, Checkbox, IconButton, Kbd, SegmentedControl, SelectField, Switch, Tabs, TextField } from '../../ui'
import type { SegmentOption, SelectOption, TabItem } from '../../ui'
import type { ControlExampleId } from './catalog'

const props = defineProps<{ kind: ControlExampleId }>()
const compactActive = ref(false)
const active = ref(false)
const checked = ref(false)
const smallChecked = ref(false)
const selection = ref('')
const projectName = ref('')
const samplePrice = ref('128.50')
const submitted = ref(false)
const validatedName = ref('')
const pending = ref(false)
const status = ref<MessageKey>('components.controls.idle')
const period = ref('today')
const darkPeriod = ref('today')
const view = ref('chart')
const compactTab = ref('overview')
const compactTabs = computed<readonly TabItem[]>(() => [
    { id: 'overview', label: t('components.demo.overview') },
    { id: 'activity', label: t('components.demo.activity') },
    { id: 'archive', label: t('components.demo.archive') },
])
const periods = computed(
    () =>
        [
            { value: 'today', label: t('components.controls.today') },
            { value: 'week', label: t('components.controls.week') },
            { value: 'month', label: t('components.controls.month'), disabled: true },
        ] as const satisfies readonly SegmentOption[],
)
const views = computed(
    () =>
        [
            { value: 'chart', label: t('components.controls.chart'), icon: ChartColumnIcon },
            { value: 'list', label: t('components.controls.list'), icon: ListIcon },
        ] as const satisfies readonly SegmentOption[],
)
const displayOptions = computed(
    () =>
        [
            { value: 'comfortable', label: t('components.controls.comfortable') },
            { value: 'compact', label: t('components.controls.compact') },
            { value: 'custom', label: t('components.controls.custom'), disabled: true },
        ] as const satisfies readonly SelectOption[],
)
const displayLabel = computed(
    () =>
        displayOptions.value.find(({ value }) => value === selection.value)?.label ??
        t('components.controls.unselected'),
)
const fieldError = computed(() =>
    submitted.value && !projectName.value.trim() ? t('components.controls.nameRequired') : undefined,
)
let timer: ReturnType<typeof setTimeout> | undefined

function previewSave() {
    pending.value = true
    status.value = 'components.controls.saving'
    timer = setTimeout(() => {
        pending.value = false
        status.value = 'components.controls.saved'
    }, 750)
}

function validate() {
    submitted.value = true
    validatedName.value = projectName.value.trim()
    status.value = fieldError.value ? 'components.controls.nameRejected' : 'components.controls.nameAccepted'
}

onUnmounted(() => clearTimeout(timer))
</script>

<template>
    <div class="control-example">
        <template v-if="props.kind === 'Button'">
            <div class="button-example-row" role="group" :aria-label="t('components.controls.regularGroup')">
                <span class="button-example-label">{{ t('components.controls.regularSize') }}</span>
                <div class="control-actions">
                    <Button variant="primary" :loading="pending" @click="previewSave">
                        <template #icon><CheckIcon class="zj-icon" aria-hidden="true" /></template>
                        {{ t('components.controls.save') }}
                    </Button>
                    <Button @click="status = 'components.controls.created'"
                        ><template #icon><PlusIcon class="zj-icon" aria-hidden="true" /></template
                        >{{ t('components.controls.new') }}</Button
                    >
                    <Button variant="outline" outline-style="dashed" @click="status = 'components.controls.logOpened'">
                        {{ t('components.controls.log') }}<ArrowRightIcon class="zj-icon" aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" @click="status = 'components.controls.resetDone'">{{
                        t('components.controls.reset')
                    }}</Button>
                    <Button disabled>{{ t('components.controls.disabled') }}</Button>
                    <IconButton
                        variant="secondary"
                        :icon="SearchIcon"
                        :label="t('components.controls.search')"
                        @click="status = 'components.controls.searchDone'"
                    />
                </div>
            </div>
            <div class="button-example-row" role="group" :aria-label="t('components.controls.compactGroup')">
                <span class="button-example-label">{{ t('components.controls.compactSize') }}</span>
                <div class="control-actions">
                    <Button variant="primary" size="sm" @click="status = 'components.controls.confirmed'">
                        <template #icon><CheckIcon class="zj-icon" aria-hidden="true" /></template
                        >{{ t('components.controls.confirm') }}
                    </Button>
                    <Button size="sm" @click="status = 'components.controls.cancelled'">{{
                        t('components.controls.cancel')
                    }}</Button>
                    <IconButton
                        variant="secondary"
                        size="sm"
                        :icon="RefreshIcon"
                        :label="t('components.controls.refresh')"
                        @click="status = 'components.controls.refreshed'"
                    />
                    <IconButton size="sm" :icon="ListIcon" :label="t('components.controls.listDisabled')" disabled />
                </div>
            </div>
            <p role="status">
                {{ t(status, status === 'components.controls.nameAccepted' ? { name: validatedName } : undefined) }}
            </p>
        </template>
        <template v-else-if="props.kind === 'SegmentedControl'">
            <div class="segment-examples">
                <div class="button-example-row">
                    <span class="button-example-label">{{ t('components.controls.lightVariants') }}</span>
                    <div class="control-actions">
                        <SegmentedControl v-model="period" :label="t('components.controls.range')" :options="periods" />
                        <SegmentedControl
                            v-model="view"
                            :label="t('components.controls.view')"
                            :options="views"
                            presentation="icon"
                        />
                    </div>
                </div>
                <div class="button-example-row">
                    <span class="button-example-label">{{ t('components.controls.darkVariants') }}</span>
                    <SegmentedControl
                        v-model="darkPeriod"
                        class="dark-segment-example"
                        :label="t('components.controls.darkRange')"
                        :options="periods"
                        variant="dark"
                    />
                </div>
                <div class="button-example-row compact-tab-example">
                    <span class="button-example-label">{{ t('components.demo.compactTabs') }}</span>
                    <Tabs
                        v-model="compactTab"
                        variant="compact"
                        :items="compactTabs"
                        :label="t('components.demo.compactTabs')"
                    >
                        <template #default="{ active }">{{ active.label }}</template>
                    </Tabs>
                </div>
            </div>
            <p role="status">
                {{ periods.find(({ value }) => value === period)?.label }} ·
                {{ views.find(({ value }) => value === view)?.label }}
            </p>
        </template>
        <template v-else-if="props.kind === 'Kbd'">
            <div class="control-actions">
                <Kbd>Esc</Kbd><span>{{ t('components.controls.close') }}</span>
            </div>
            <div class="control-actions">
                <Kbd>Ctrl</Kbd><span>+</span><Kbd>K</Kbd><span>{{ t('components.controls.searchAction') }}</span>
            </div>
            <p>{{ t('components.controls.kbdHelp') }}</p>
        </template>
        <template v-else-if="props.kind === 'Switch'">
            <Switch
                v-model="active"
                :label="t('components.controls.autoRefresh')"
                :description="t('components.controls.autoRefreshDescription')"
            />
            <Switch :model-value="true" :label="t('components.controls.launch')" disabled />
            <div class="control-actions">
                <span aria-hidden="true">{{ t('components.controls.compactSwitch') }}</span><Switch
                    v-model="compactActive"
                    :label="t('components.controls.compactSwitch')"
                    hide-label
                />
            </div>
            <p role="status">{{ t(active ? 'components.controls.isOn' : 'components.controls.isOff') }}</p>
        </template>
        <template v-else-if="props.kind === 'SelectField'">
            <SelectField
                v-model="selection"
                truncate
                :label="t('components.controls.density')"
                :options="displayOptions"
                :placeholder="t('components.controls.select')"
                :description="t('components.controls.selectHelp')"
            />
            <p role="status">{{ t('components.controls.currentOption', { option: displayLabel }) }}</p>
        </template>
        <template v-else-if="props.kind === 'TextField'">
            <form class="control-form" @submit.prevent="validate">
                <TextField
                    v-model="projectName"
                    name="workspace"
                    :label="t('components.controls.workspaceName')"
                    autocomplete="off"
                    maxlength="30"
                    :placeholder="t('components.controls.namePlaceholder')"
                    :description="t('components.controls.nameLength')"
                    :error="fieldError"
                />
                <Button variant="primary" type="submit" size="sm">{{ t('components.controls.validate') }}</Button>
            </form>
            <p role="status">
                {{ t(status, status === 'components.controls.nameAccepted' ? { name: validatedName } : undefined) }}
            </p>
            <div class="price-example">
                <TextField
                    v-model="samplePrice"
                    presentation="large"
                    :size="12"
                    :label="t('components.controls.unitPrice')"
                    inputmode="decimal"
                />
            </div>
        </template>
        <template v-else>
            <Checkbox v-model="checked" :label="t('components.controls.includeArchived')" />
            <Checkbox :model-value="true" :label="t('components.controls.includeWorkspace')" disabled />
            <Checkbox v-model="smallChecked" size="sm" :label="t('components.controls.includeCompleted')" />
            <p role="status">
                {{ checked ? t('components.controls.allProjects') : t('components.controls.activeProjects') }}
            </p>
        </template>
    </div>
</template>

<style scoped>
.control-example {
    display: grid;
    justify-items: start;
    gap: 14px;
}
.button-example-row {
    display: grid;
    gap: 8px;
}
.segment-examples {
    display: flex;
    flex-wrap: wrap;
    gap: 14px 22px;
    align-items: start;
}
.dark-segment-example {
    justify-self: start;
}
.compact-tab-example {
    inline-size: min(100%, 280px);
}
.button-example-label {
    color: var(--zj-ui-muted);
    font-size: var(--zj-text-caption, 12px);
}
.control-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 9px;
    align-items: center;
}
.control-example :is(.zj-field, .control-form) {
    inline-size: min(100%, 320px);
}
.control-form {
    display: grid;
    justify-items: start;
    gap: 10px;
}
.price-example {
    inline-size: 100%;
}
.control-example p {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
    overflow-wrap: anywhere;
}
</style>
