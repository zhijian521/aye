<script setup lang="ts">
import { computed } from 'vue'
import { SectionHeader, SegmentedControl, SurfacePanel } from '../../ui'
import { languageLoadFailed, languageLoading, languagePreference, setLanguage, t } from '../../localization'

const options = computed(() => [
    { value: 'zh-CN', label: '简体中文' },
    { value: 'en-US', label: 'English' },
    { value: 'system', label: t('settings.system') },
])

function select(value: string) {
    if (value === 'zh-CN' || value === 'en-US' || value === 'system') void setLanguage(value)
}
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="language-settings" aria-labelledby="language-settings-title">
        <SectionHeader
            heading-id="language-settings-title"
            :title="t('settings.language')"
            :description="t('settings.languageHint')"
        />
        <SegmentedControl
            :model-value="languagePreference"
            :label="t('settings.language')"
            :options="options"
            @update:model-value="select"
        />
        <p v-if="languageLoading || languageLoadFailed" class="language-status" role="status">
            {{ t(languageLoading ? 'settings.loadingLanguage' : 'settings.languageError') }}
        </p>
    </SurfacePanel>
</template>

<style scoped>
.language-settings {
    display: grid;
    justify-items: start;
    gap: var(--zj-space-md);
}
.language-status {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
</style>
