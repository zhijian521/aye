<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ghostRange, ghostTolerance, hasLikelyGhostRange } from './ghost-range'
import type { MatchPosition } from './match'

const { position, highProbability } = defineProps<{ position: MatchPosition; highProbability?: boolean }>()
const mapUrl = import.meta.env.BASE_URL + 'game/maps/'
const imageFailed = ref(false)
const hasImage = computed(() => Boolean(position.image) && !imageFailed.value)
watch(
    () => position.image,
    () => {
        imageFailed.value = false
    },
)
const marker = computed(() => ({
    left: `${(position.x / position.maxX) * 100}%`,
    bottom: `${(position.y / position.maxY) * 100}%`,
}))
function box(likely = false) {
    const { left, right, bottom, top } = ghostRange(position, likely)
    const { maxX, maxY } = position
    return {
        left: `${(left / maxX) * 100}%`,
        right: `${((maxX - right) / maxX) * 100}%`,
        bottom: `${(bottom / maxY) * 100}%`,
        top: `${((maxY - top) / maxY) * 100}%`,
    }
}
const range = computed(() => position.precision === 'range' && box())
const likelyRange = computed(() => highProbability && hasLikelyGhostRange(position) && box(true))
</script>

<template>
    <figure class="task-coordinate">
        <div class="coordinate-stage" :class="{ 'is-schematic': !hasImage }">
            <img
                v-if="hasImage"
                :src="mapUrl + position.image"
                :alt="`${position.map}地图`"
                draggable="false"
                @error="imageFailed = true"
            />
            <span v-if="range" class="coordinate-range" :style="range" aria-hidden="true"></span>
            <span
                v-if="likelyRange"
                class="coordinate-range coordinate-likely"
                :style="likelyRange"
                aria-hidden="true"
            ></span>
            <span
                v-if="position.precision !== 'whole'"
                class="coordinate-marker"
                :style="marker"
                aria-hidden="true"
            ></span>
        </div>
        <figcaption>
            {{
                position.precision === 'whole'
                    ? '该地图没有可靠坐标，请在整层查找。'
                    : `坐标 ${position.x}, ${position.y}${position.precision === 'range' ? ` · 官方 ±${ghostTolerance}` : ' · 精确点'}`
            }}
            <span v-if="!hasImage"> · 坐标示意，非游戏地图</span>
        </figcaption>
    </figure>
</template>

<style scoped>
.task-coordinate {
    display: grid;
    justify-items: start;
    gap: 6px;
    margin: 0;
}
.coordinate-stage {
    position: relative;
    max-inline-size: 100%;
    border-radius: 8px;
    overflow: hidden;
}
.coordinate-stage img {
    display: block;
    inline-size: auto;
    block-size: auto;
    max-inline-size: 100%;
    max-block-size: 460px;
}
.coordinate-stage.is-schematic {
    inline-size: min(100%, 235px);
    aspect-ratio: 1;
    border: 1px solid var(--zj-border);
    background:
        repeating-linear-gradient(to right, transparent 0 calc(25% - 1px), var(--zj-border) calc(25% - 1px) 25%),
        repeating-linear-gradient(to top, transparent 0 calc(25% - 1px), var(--zj-border) calc(25% - 1px) 25%);
}
.coordinate-range {
    position: absolute;
    border: 1px solid var(--mh-map-range-edge);
    background: var(--mh-map-range-fill);
}
.coordinate-likely {
    border-color: var(--mh-map-likely-edge, #fff0ab);
    background: var(--mh-map-likely-fill, #c444337a);
}
.coordinate-marker {
    position: absolute;
    translate: -50% 50%;
    inline-size: 12px;
    block-size: 12px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: var(--mh-map-marker);
    box-shadow: 0 0 0 1px #3a1924;
}
.task-coordinate figcaption {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
</style>
