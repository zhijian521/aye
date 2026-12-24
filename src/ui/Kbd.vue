<template>
    <kbd class="zj-keycap"><slot /></kbd>
</template>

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
    border-block-end: 2px solid var(--zj-keycap-edge, #65696780);
    box-shadow:
        inset 0 1px #ffffff65,
        0 1px 0 #3c403f65,
        0 2px 2px #24262522;
    color: inherit;
    font: inherit;
    font-size: var(--zj-text-fine, 11px);
    line-height: 1;
    white-space: nowrap;
}
@media (forced-colors: active) {
    .zj-keycap {
        border-color: CanvasText;
    }
}
</style>
