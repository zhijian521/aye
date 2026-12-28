<script setup lang="ts">
import { t } from '../../localization'
import LanguageSettings from './LanguageSettings.vue'
import { PageHeading, SectionHeader, SurfacePanel, Switch } from '../../ui'
import type { SearchEngine } from '../../contracts/home-shortcuts'
import type { DesktopPet } from './desktop-pet'
import SearchEngineSettings from './SearchEngineSettings.vue'
import ThemeSettings from './ThemeSettings.vue'

defineProps<{ pet?: DesktopPet; petIcon?: string; searchEngine: SearchEngine; searchReady: boolean }>()
const emit = defineEmits<{ searchEngine: [engine: SearchEngine] }>()
</script>

<template>
    <div class="general-settings">
        <PageHeading :title="t('settings.general')" />
        <LanguageSettings />
        <SurfacePanel v-if="pet" as="section" variant="raised" aria-labelledby="pet-settings-title">
            <SectionHeader
                heading-id="pet-settings-title"
                :title="t('settings.pet.title')"
                :description="t('settings.pet.hint')"
            >
                <template #badge><img :src="petIcon" alt="" width="26" height="26" draggable="false" /></template>
                <template #actions>
                    <Switch
                        :model-value="pet.enabled.value"
                        :aria-disabled="pet.busy.value"
                        :label="t('settings.pet.title')"
                        hide-label
                        @click="pet.busy.value && $event.preventDefault()"
                        @update:model-value="pet.setEnabled"
                    />
                </template>
            </SectionHeader>
            <p v-if="pet.failed.value" role="alert">{{ t('settings.pet.failed') }}</p>
            <p v-else-if="pet.sessionOnly.value" role="status">{{ t('settings.pet.session') }}</p>
        </SurfacePanel>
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
</style>
