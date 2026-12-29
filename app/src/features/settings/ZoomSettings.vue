<script setup lang="ts">
import { t } from '../../localization'
import { SectionHeader, SelectField, SurfacePanel } from '../../ui'
import { zoomLevels, type WindowZoom } from './window-zoom'

defineProps<{ zoom: WindowZoom }>()
const options = zoomLevels.map((level) => ({ value: String(level), label: `${level}%` }))
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="zoom-settings" aria-labelledby="zoom-settings-title">
        <SectionHeader
            heading-id="zoom-settings-title"
            :title="t('settings.zoom.title')"
            :description="t('settings.zoom.hint')"
        />
        <SelectField
            :model-value="String(zoom.percent.value)"
            :label="t('settings.zoom.level')"
            :options="options"
            @update:model-value="zoom.setPercent(Number($event))"
        />
        <p v-if="zoom.failed.value" role="alert">{{ t('settings.zoom.failed') }}</p>
        <p v-else-if="zoom.sessionOnly.value" role="status">{{ t('settings.zoom.session') }}</p>
    </SurfacePanel>
</template>

<style scoped>
.zoom-settings :deep(.zj-field-label) {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
</style>
