<script setup lang="ts">
import type { ProjectTeamStepReceipt } from '../../contracts/agent-projects'
import { t } from '../../localization'

defineProps<{ check: NonNullable<ProjectTeamStepReceipt['check']> }>()
</script>

<template>
    <span>
        {{ t(`agent.work.check.${check[0].type}`) }}
        <bdi v-if="'path' in check[0]">{{ check[0].path }}</bdi>
        <bdi v-if="check[0].type === 'wasm'"> · {{ check[0].module }}</bdi> ·
        {{ t(`agent.work.output.${check[1].output}`) }} ·
        {{ t('agent.work.exitCode', { code: check[1].exitCode }) }}
        <bdi v-if="check[1].detail"> · {{ check[1].detail }}</bdi>
    </span>
</template>
