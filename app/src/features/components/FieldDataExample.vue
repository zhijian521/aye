<script setup lang="ts">
import { activeLocale, t } from '../../localization'
import { datePickerLabels } from '../../localization/date-picker'
import { computed, ref, shallowRef } from 'vue'
import {
    Button,
    ConfirmDialog,
    DataTable,
    DateTimeField,
    Disclosure,
    FileField,
    ProgressIndicator,
    TextareaField,
} from '../../ui'

defineProps<{ kind: string }>()
const day = ref('2026-12-05')
const month = ref('2026-12')
const time = ref('09:30')
const note = ref('')
const file = shallowRef<File | null>(null)
const open = ref(false)
const confirmed = ref(false)
const percent = ref(65)
const columns = computed(() => [
    { key: 'period', label: t('components.field.period') },
    { key: 'count', label: t('components.field.count'), numeric: true },
    { key: 'change', label: t('components.field.change'), numeric: true },
])
const rows = computed(() => [
    { id: 'am', cells: { period: t('components.field.am'), count: 16, change: '+4' } },
    { id: 'pm', cells: { period: t('components.field.pm'), count: 0, change: -2 } },
])

function openConfirm() {
    confirmed.value = false
    open.value = true
}

function confirmClear() {
    confirmed.value = true
    open.value = false
}
</script>

<template>
    <div v-if="kind === 'DateTimeField'" class="date-fields">
        <DateTimeField
            v-model="day"
            presentation="large"
            :label="t('components.field.date')"
            :picker-locale="activeLocale"
            :picker-labels="datePickerLabels"
            :picker-label="t('datePicker.choose', { label: t('components.field.date') })"
            min="2026-12-01"
            max="2027-01-31"
            step="2"
            :description="t('components.field.everyOtherDay')"
        />
        <DateTimeField
            v-model="month"
            type="month"
            :label="t('components.field.month')"
            :picker-locale="activeLocale"
            :picker-labels="datePickerLabels"
            :picker-label="t('datePicker.choose', { label: t('components.field.month') })"
        />
        <DateTimeField
            v-model="time"
            type="time"
            presentation="large"
            :label="t('components.field.time')"
            :picker-locale="activeLocale"
            :picker-labels="datePickerLabels"
            :picker-label="t('datePicker.choose', { label: t('components.field.time') })"
        />
    </div>
    <TextareaField
        v-else-if="kind === 'TextareaField'"
        v-model="note"
        :label="t('components.field.notes')"
        maxlength="120"
        :description="t('components.field.characterCount', { count: note.length })"
    />
    <FileField
        v-else-if="kind === 'FileField'"
        v-model="file"
        :label="t('components.field.file')"
        :choose-label="t('components.field.chooseFile')"
        :empty-label="t('components.field.noFile')"
        :clear-label="t('common.clear')"
        :clear-aria-label="t('components.field.clearFile')"
        :description="t('components.field.fileDescription')"
    />
    <Disclosure v-else-if="kind === 'Disclosure'" :summary="t('components.field.showCriteria')">{{
        t('components.field.criteria')
    }}</Disclosure>
    <template v-else-if="kind === 'ConfirmDialog'">
        <Button @click="openConfirm">{{ t('components.field.openConfirm') }}</Button>
        <ConfirmDialog
            v-model:open="open"
            :close-label="t('common.closeDialog')"
            :title="t('components.field.clearTitle')"
            :description="t('components.field.clearDescription')"
            :confirm-label="t('components.field.confirmClear')"
            :cancel-label="t('components.field.keepSample')"
            @confirm="confirmClear"
        />
        <p v-if="confirmed" role="status">{{ t('components.field.confirmed') }}</p>
    </template>
    <DataTable
        v-else-if="kind === 'DataTable'"
        :label="t('components.field.table')"
        :columns="columns"
        :rows="rows"
        :empty-label="t('common.noData')"
        :scroll-label="t('components.field.scrollTable', { label: t('components.field.table') })"
    />
    <div v-else class="progress-demo">
        <ProgressIndicator shape="ring" :label="t('components.field.progress')" :percent="percent" />
        <div>
            <ProgressIndicator :label="t('components.field.segmentedProgress')" :percent="percent" /><label
                >{{ t('components.field.adjustProgress') }}
                <input v-model.number="percent" type="range" min="0" max="100"
            /></label>
        </div>
    </div>
</template>

<style scoped>
.date-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
    gap: 14px;
}
.progress-demo {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
    align-items: center;
}
.progress-demo label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-block-start: 8px;
    font-size: var(--zj-text-caption, 12px);
}
.progress-demo input {
    accent-color: var(--zj-focus);
}
</style>
