<script setup lang="ts">
import { computed } from 'vue'
import { Button, ZhijianIcons } from '../../ui'

const props = defineProps<{
    label: string
    min: number
    max: number
    step?: number
    unit?: string
    track?: string
    resetLabel: string
}>()
const value = defineModel<number>({ required: true })
const emit = defineEmits<{ reset: [] }>()
const progress = computed(() => ((value.value - props.min) / (props.max - props.min)) * 100 + '%')
</script>

<template>
    <div class="slider">
        <label>
            {{ label }}
            <input
                v-model.number="value"
                type="range"
                :min="min"
                :max="max"
                :step="step"
                :aria-valuetext="String(value) + (unit || '')"
                :style="{ '--progress': progress, '--track': track }"
            />
        </label>
        <output>{{ value }}{{ unit }}</output>
        <Button size="sm" variant="ghost" :aria-label="resetLabel" :title="resetLabel" @click="emit('reset')">
            <ZhijianIcons.ResetIcon class="zj-icon" aria-hidden="true" />
        </Button>
    </div>
</template>

<style scoped>
.slider,
label {
    display: flex;
    gap: 10px;
    align-items: center;
    min-width: 0;
}
label {
    flex: 1;
    gap: 16px;
}
input {
    min-width: 60px;
    flex: 1;
    margin: 0;
    height: 30px;
    cursor: pointer;
    accent-color: var(--zj-focus);
}
output {
    min-width: 4.5ch;
    text-align: end;
    font-variant-numeric: tabular-nums;
}
.slider button {
    padding-inline: 6px;
}
@supports selector(input::-webkit-slider-thumb) {
    @media (forced-colors: none) {
        input {
            appearance: none;
            border: none;
            background: transparent;
            --fill: linear-gradient(
                to right,
                var(--zj-control-on) var(--progress),
                var(--zj-control-track) var(--progress)
            );
        }
        input::-webkit-slider-runnable-track {
            background: var(--track, var(--fill));
            box-shadow: inset 0 0 0 1px var(--zj-border);
            height: 6px;
            border-radius: 6px;
        }
        input::-webkit-slider-thumb {
            appearance: none;
            margin-top: -5px;
            width: 16px;
            height: 16px;
            border-radius: 50%;
            background: var(--zj-button-primary-ink);
            border: 2px solid var(--zj-button-primary-surface);
            box-shadow: var(--zj-compact-shadow);
        }
        input:is(:hover, :focus-visible)::-webkit-slider-thumb {
            outline: 4px solid var(--zj-control-track);
        }
    }
}
</style>
