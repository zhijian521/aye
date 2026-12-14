<script setup lang="ts">
defineProps<{ percent: number | null }>()
</script>

<template>
  <span class="track" aria-hidden="true">
    <span class="fill" :style="{ width: (percent ?? 0) + '%' }" />
  </span>
</template>

<style scoped>
.track {
  display: block;
  height: 10px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--zj-control-track);
  box-shadow: var(--zj-inset-shadow), inset 0 2px 3px #0002, 0 1px 0 #fff2;
}
.fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(#fff5, #fff1 44%, transparent 50%, #0002), var(--zj-focus);
  box-shadow: inset 0 1px 1px #fff6, inset 0 -1px 1px #0003, 1px 0 2px #0002;
}
@media (forced-colors: active) {
  .track { border: 1px solid CanvasText; }
  .fill { background: Highlight; forced-color-adjust: none; }
}
</style>
