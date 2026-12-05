<template><kbd class="zj-keycap"><slot /></kbd></template>

<style scoped>
.zj-keycap {
  display: inline-grid;
  place-items: center;
  min-inline-size: 20px;
  min-block-size: 20px;
  padding-inline: 4px;
  border: 1px solid currentColor;
  border-color: var(--zj-keycap-border, #42474640);
  border-radius: 5px;
  background: var(--zj-keycap-surface, #f3f7f44a);
  box-shadow: 0 1px #42474626;
  color: inherit;
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}
@media (forced-colors: active) { .zj-keycap { border-color: CanvasText; } }
</style>
