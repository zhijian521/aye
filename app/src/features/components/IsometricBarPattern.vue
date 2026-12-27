<script setup lang="ts">
import { t } from '../../localization'
import { DotDistributionChart, IsometricBarChart, SectionHeader, SurfacePanel } from '../../ui'
import { chartLabels, dotChartLabels, sampleDotPoints, sampleEventId } from './examples'
</script>

<template>
    <section class="isometric-pattern" :aria-label="t('components.chart.experiment')">
        <SurfacePanel as="section" variant="quiet" class="experiment-panel">
            <SectionHeader
                :title="t('components.chart.isometricView')"
                :description="t('components.chart.sharedTimeline')"
            />
            <IsometricBarChart
                :label="t('components.chart.isometricTimeline')"
                :points="sampleDotPoints"
                v-bind="chartLabels"
                :highlighted-event-id="sampleEventId"
            />
        </SurfacePanel>
        <SurfacePanel as="section" variant="quiet" class="experiment-panel">
            <SectionHeader :title="t('components.chart.dotComparison')" />
            <DotDistributionChart
                :label="t('components.chart.dotTimeline')"
                :points="sampleDotPoints"
                v-bind="dotChartLabels"
                :highlighted-event-id="sampleEventId"
            />
        </SurfacePanel>
    </section>
</template>

<style scoped>
.isometric-pattern {
    display: grid;
    gap: 12px;
}
.experiment-panel {
    --zj-panel-padding: clamp(12px, 2.4vw, 22px);
    --zj-panel-radius: 16px;
    display: grid;
    gap: 12px;
    min-inline-size: 0;
}
</style>
