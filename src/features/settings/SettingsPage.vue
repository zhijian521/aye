<script setup lang="ts">
import { t } from '../../localization'
import LanguageSettings from './LanguageSettings.vue'
import { PageHeading } from '../../ui'
import SearchEngineSettings from './SearchEngineSettings.vue'
import ThemeSettings from './ThemeSettings.vue'

defineProps<{ description: string }>()
</script>

<template>
  <div class="general-settings">
    <PageHeading :title="t('settings.general')" :description="description" />
    <LanguageSettings />
    <ThemeSettings />
    <SearchEngineSettings />
    <slot />
  </div>
</template>

<style scoped>
.general-settings { container: general-settings / inline-size; display: grid; gap: var(--zj-space-xl); min-inline-size: 0; max-inline-size: 68rem; margin-inline: auto; }
</style>
