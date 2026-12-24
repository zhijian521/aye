<script setup lang="ts">
import { goalIcon } from './goal-icons'
import type { GoalEntry } from './progress'

defineProps<{ entry: GoalEntry }>()
</script>

<template>
    <img class="symbol" :src="goalIcon(entry.record.draft)" alt="" aria-hidden="true" />
</template>

<style scoped>
.symbol {
    flex: none;
    inline-size: 36px;
    block-size: 36px;
    object-fit: contain;
}
</style>
