<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../localization'
import { SegmentedControl, SurfacePanel, ZhijianIcons } from '../../ui'
import type { SegmentOption } from '../../ui'
import { validSearchEngine, type SearchEngine } from '../../contracts/home-shortcuts'

const props = defineProps<{ engine: SearchEngine; disabled: boolean }>()
const emit = defineEmits<{ select: [engine: SearchEngine] }>()
const selected = computed({
    get: () => props.engine,
    set: (value) => {
        if (validSearchEngine(value)) emit('select', value)
    },
})
const options: SegmentOption[] = [
    { value: 'google', label: 'Google' },
    { value: 'bing', label: 'Bing' },
    { value: 'duckduckgo', label: 'DuckDuckGo' },
]
</script>

<template>
    <SurfacePanel as="section" variant="raised" class="search-settings" aria-labelledby="search-settings-title">
        <header class="settings-heading">
            <span class="settings-mark"><ZhijianIcons.SearchIcon aria-hidden="true" /></span>
            <div>
                <h2 id="search-settings-title">{{ t('settings.searchEngine') }}</h2>
                <p>{{ t('settings.searchEngineHint') }}</p>
            </div>
        </header>
        <SegmentedControl
            v-model="selected"
            :label="t('settings.defaultSearchEngine')"
            :options="options"
            :disabled="disabled"
        />
    </SurfacePanel>
</template>

<style scoped>
.search-settings {
    display: grid;
    gap: var(--zj-space-lg);
}
.settings-heading {
    display: flex;
    align-items: center;
    gap: 11px;
    min-width: 0;
}
.settings-mark {
    display: grid;
    flex: none;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: var(--zj-radius);
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.settings-mark svg {
    width: 21px;
    height: 21px;
}
.settings-heading h2 {
    margin: 0 0 3px;
    font-size: var(--zj-text-section);
    font-weight: 400;
}
.settings-heading p {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.search-settings :deep(.segmented-control) {
    justify-self: start;
    max-width: 100%;
}
@media (max-width: 480px) {
    .settings-heading {
        align-items: flex-start;
    }
}
</style>
