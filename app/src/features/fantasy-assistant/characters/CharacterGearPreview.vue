<script setup lang="ts">
import type { CharacterAsset } from '../../../contracts/characters'
import HoverFlyout from '../../../ui/HoverFlyout.vue'
import CharacterGearDetails from './CharacterGearDetails.vue'

defineProps<{ asset?: CharacterAsset }>()
</script>

<template>
    <HoverFlyout variant="detail" :enabled="!!asset">
        <template #default="{ triggerAttrs }"><slot :trigger-attrs="triggerAttrs" /></template>
        <template #content><CharacterGearDetails v-if="asset" :asset="asset" preview /></template>
    </HoverFlyout>
</template>
