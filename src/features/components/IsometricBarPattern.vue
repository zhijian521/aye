<script setup lang="ts">
import { BarChart, InlineNotice, SectionHeader, SurfacePanel } from '../../ui'
import type { BarChartPoint } from '../../ui'

const samples = [5, 8, 6, 11, 9, 7].map((value, index) => ({
  id: String(index), label: `周${'一二三四五六'[index]}`, value,
})) satisfies readonly BarChartPoint[]
const spacing = 53
const depth = 20
const baseline = 167
const origin = 24
const bars = samples.map(({ value, label }, index) => ({ x: origin + index * spacing + 12, height: value * 8, value, label }))
</script>

<template>
  <section class="isometric-pattern" aria-label="等距柱图实验预览">
    <SurfacePanel as="section" variant="quiet" class="experiment-panel">
      <SectionHeader title="等距展示" description="一组示例数据，两种读法。" />
      <figure class="experiment-figure">
        <svg viewBox="0 38 380 164" role="img" aria-label="六根由左至右排列的周度等距柱，精确数值见后方二维对照">
          <path d="M14 167H339L364 147H39Z" class="floor" />
          <path v-for="index in 6" :key="index" :d="`M${origin + index * spacing - 16} 167l25 -20`" class="grid-line" />
          <g v-for="{ x, height, value, label } in bars" :key="label" class="iso-column">
            <title>{{ label }}：{{ value }}</title>
            <path :d="`M${x} ${baseline}h22v${-height}h-22Z`" class="front" />
            <path :d="`M${x + 22} ${baseline}l${depth} -14v${-height}l${-depth} 14Z`" class="side" />
            <path :d="`M${x} ${baseline - height}h22l${depth} -14h-22Z`" class="top" />
            <text :x="x + 11" y="188" text-anchor="middle">{{ label }}</text>
          </g>
        </svg>
      </figure>
      <InlineNotice>立体面仅用于展示；需要精确对比时，使用下方二维柱图与数据表。</InlineNotice>
    </SurfacePanel>
    <SurfacePanel as="section" variant="quiet" class="experiment-panel">
      <SectionHeader title="二维对照" />
      <BarChart label="周度示例" category-label="星期" value-label="运行次数" :points="samples" />
    </SurfacePanel>
  </section>
</template>

<style scoped>
.isometric-pattern { display: grid; gap: 12px; }
.experiment-panel { --zj-panel-padding: clamp(12px, 2.4vw, 22px); --zj-panel-radius: 16px; --zj-panel-quiet-background: #eaf0ebab; display: grid; gap: 12px; min-inline-size: 0; }
.experiment-figure { display: grid; place-items: center; margin: 0; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); background: #f1f5f185; }
.experiment-figure svg { display: block; inline-size: min(100%, 430px); padding-inline: 6px; }
.floor { fill: #dce6df; stroke: #7b8b804b; }
.grid-line { fill: none; stroke: #7b8b806b; }
.front { fill: #668378; }
.side { fill: #435e53; }
.top { fill: #a8bfb2; }
.iso-column path { stroke: #4a665a; stroke-width: .6; }
.iso-column text { fill: #32493e; font-size: 11px; }
@media (forced-colors: active) {
  .experiment-figure svg { forced-color-adjust: none; }
  .floor, .front, .top { fill: Canvas; }
  .side { fill: CanvasText; }
  .floor, .grid-line, .iso-column path { stroke: CanvasText; }
  .iso-column text { fill: CanvasText; }
}
</style>
