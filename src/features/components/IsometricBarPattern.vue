<script setup lang="ts">
import { DotDistributionChart, IsometricBarChart, SectionHeader, SurfacePanel } from '../../ui'
import { sampleCurrentTime, sampleDotPoints, sampleEventId } from './examples'
</script>

<template>
  <section class="isometric-pattern" aria-label="等距柱图实验预览">
    <SurfacePanel as="section" variant="quiet" class="experiment-panel">
      <SectionHeader title="等距展示" description="与点阵图使用同一条 24 小时时间轴。" />
      <IsometricBarChart label="24 小时运行分布" :points="sampleDotPoints" actual-label="已运行"
        :current-marker="`当前 ${sampleCurrentTime}`" :highlighted-event-id="sampleEventId" />
    </SurfacePanel>
    <SurfacePanel as="section" variant="quiet" class="experiment-panel">
      <SectionHeader title="点阵对照" />
      <DotDistributionChart label="24 小时运行点阵" :points="sampleDotPoints" actual-label="已运行"
        :current-marker="`当前 ${sampleCurrentTime}`" :highlighted-event-id="sampleEventId" />
    </SurfacePanel>
  </section>
</template>

<style scoped>
.isometric-pattern { display: grid; gap: 12px; }
.experiment-panel { --zj-panel-padding: clamp(12px, 2.4vw, 22px); --zj-panel-radius: 16px; display: grid; gap: 12px; min-inline-size: 0; }
</style>
