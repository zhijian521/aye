<script setup lang="ts">
import { t } from '../../localization'
import LanguageSettings from './LanguageSettings.vue'
import { PageHeading, SectionHeader, SurfacePanel, Switch } from '../../ui'
import type { SearchEngine } from '../../contracts/home-shortcuts'
import type { DesktopPet } from './desktop-pet'
import SearchEngineSettings from './SearchEngineSettings.vue'
import ThemeSettings from './ThemeSettings.vue'
import ZoomSettings from './ZoomSettings.vue'
import type { WindowZoom } from './window-zoom'

defineProps<{
    pet?: DesktopPet
    petIcon?: string
    zoom?: WindowZoom
    searchEngine: SearchEngine
    searchReady: boolean
}>()
const emit = defineEmits<{ searchEngine: [engine: SearchEngine] }>()
</script>

<template>
    <div class="general-settings">
        <PageHeading :title="t('settings.general')" />
        <div class="general-cards">
            <LanguageSettings />
            <ZoomSettings v-if="zoom" :zoom="zoom" />
            <SurfacePanel v-if="pet" as="section" variant="raised" aria-labelledby="pet-settings-title">
                <SectionHeader
                    heading-id="pet-settings-title"
                    :title="t('settings.pet.title')"
                    :description="t('settings.pet.hint')"
                />
                <div class="pet-control">
                    <img :src="petIcon" alt="" width="30" height="30" draggable="false" />
                    <Switch
                        :model-value="pet.enabled.value"
                        :aria-disabled="pet.busy.value"
                        :label="t('settings.pet.title')"
                        hide-label
                        @click="pet.busy.value && $event.preventDefault()"
                        @update:model-value="pet.setEnabled"
                    />
                </div>
                <Switch
                    v-if="pet.enabled.value"
                    :model-value="pet.externalKeys.value"
                    :aria-disabled="pet.busy.value"
                    :label="t('settings.pet.externalKeys')"
                    @click="pet.busy.value && $event.preventDefault()"
                    @update:model-value="pet.setExternalKeys"
                />
                <p v-if="pet.failed.value" role="alert">{{ t('settings.pet.failed') }}</p>
                <p v-else-if="pet.sessionOnly.value" role="status">{{ t('settings.pet.session') }}</p>
            </SurfacePanel>
        </div>
        <ThemeSettings />
        <SearchEngineSettings :engine="searchEngine" :disabled="!searchReady" @select="emit('searchEngine', $event)" />
        <slot />
    </div>
</template>

<style scoped>
.general-settings {
    container: general-settings / inline-size;
    display: grid;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    max-inline-size: 68rem;
    margin-inline: auto;
}
.general-cards {
    display: flex;
    flex-wrap: wrap;
    gap: var(--zj-page-gap);
}
.general-cards > * {
    flex: 1 1 16.5rem;
    display: grid;
    grid-template-rows: 1fr auto;
    place-items: start;
    gap: var(--zj-space-md);
}
.general-cards :deep(p[role]) {
    margin: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
}
.pet-control {
    display: flex;
    align-items: center;
    gap: var(--zj-space-md);
    min-block-size: var(--zj-control-height);
}
</style>
