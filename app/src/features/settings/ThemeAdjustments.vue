<script setup lang="ts">
import { computed, ref } from 'vue'
import { t } from '../../localization'
import { Button, SelectField, Tabs, ZhijianIcons } from '../../ui'
import { defaults, depths, fonts, walls, type Draft } from './theme-appearance'
import type { Original } from './theme-colors'
import ThemeColorField from './ThemeColorField.vue'
import ThemeColors from './ThemeColors.vue'
import ThemeSlider from './ThemeSlider.vue'

const props = defineProps<{ original: Original }>()
const draft = defineModel<Draft>({ required: true })
const tab = ref('colors')
const sections = computed(() =>
    (['colors', 'wall', 'type'] as const).map((id) => ({
        id,
        label: t(`settings.look.${id}`),
    })),
)
const colors = computed(() => ({ ...props.original, ...draft.value.colors }))
const sliders = computed(() => {
    if (tab.value === 'type')
        return [
            { key: 'size', min: 12, max: 18, step: 1, unit: ' px' },
            { key: 'leading', min: 1.3, max: 2.1, step: 0.05, unit: '' },
        ] as const
    return (
        [
            { key: 'angle', min: 0, max: 360, step: 1, unit: '°' },
            { key: 'strength', min: 0, max: 100, step: 1, unit: '%' },
        ] as const
    ).filter(
        (row) =>
            draft.value.wall === 'gradient' ||
            (row.key === 'strength' && ['glow', 'illustration'].includes(draft.value.wall)),
    )
})
function options(ids: readonly (Draft['font'] | Draft['wall'] | Draft['depth'])[]) {
    return ids.map((value) => ({ value, label: t(`settings.look.${value}`) }))
}
function restore() {
    const { size, font, leading, colors } = draft.value
    if (tab.value === 'colors') draft.value.colors = {}
    if (tab.value === 'type')
        Object.assign(draft.value, { size: defaults.size, font: defaults.font, leading: defaults.leading })
    if (tab.value === 'wall') draft.value = { ...defaults, size, font, leading, colors }
}
</script>

<template>
    <div class="adjustments">
        <Tabs v-model="tab" :items="sections" :label="t('settings.look.manage')" :focus-panel="false">
            <div class="panel" :key="tab">
                <ThemeColors v-if="tab === 'colors'" v-model="draft.colors" :original="original" />
                <template v-else>
                    <div v-if="tab === 'wall'" class="fields">
                        <SelectField v-model="draft.wall" :label="t('settings.look.wall')" :options="options(walls)" />
                        <SelectField
                            v-model="draft.depth"
                            :label="t('settings.look.shadow')"
                            :options="options(depths)"
                        />
                        <template v-if="draft.wall === 'gradient'">
                            <div v-for="key in ['from', 'to'] as const" :key="key" class="endpoint">
                                <span>{{ t(`settings.look.${key}`) }}</span>
                                <ThemeColorField
                                    :model-value="draft[key] || (key === 'from' ? colors.surface : colors.key)"
                                    :label="t(`settings.look.${key}`)"
                                    :hex-label="t(`settings.look.${key}`) + ' HEX'"
                                    @update:model-value="draft[key] = $event"
                                />
                            </div>
                        </template>
                    </div>
                    <SelectField
                        v-else
                        v-model="draft.font"
                        :label="t('settings.look.font')"
                        :options="options(fonts)"
                    />
                    <div class="ranges" :class="{ paired: tab === 'wall' && sliders.length === 2 }">
                        <ThemeSlider
                            v-for="row of sliders"
                            :key="row.key"
                            v-model="draft[row.key]"
                            :min="row.min"
                            :max="row.max"
                            :step="row.step"
                            :unit="row.unit"
                            :label="t(`settings.look.${row.key}`)"
                            :reset-label="t('settings.look.restore', { role: t(`settings.look.${row.key}`) })"
                            @reset="draft[row.key] = defaults[row.key]"
                        />
                    </div>
                </template>
            </div>
        </Tabs>
        <Button class="restore" size="sm" variant="ghost" @click="restore">
            <template #icon><ZhijianIcons.ResetIcon class="zj-icon" aria-hidden="true" /></template>
            {{ t('settings.look.resetGroup') }}
        </Button>
    </div>
</template>

<style scoped>
.adjustments {
    display: grid;
    min-height: 0;
    position: relative;
}
.adjustments :deep(.tabs) {
    min-height: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
}
.adjustments :deep([role='tabpanel']) {
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    container: appearance-panel / inline-size;
}
.adjustments :deep(.tab-list) {
    padding-inline-end: 9em;
}
.adjustments :deep(.tab-list button) {
    font-size: var(--zj-text-control);
    padding-inline: 0.75em;
    padding-block: 6px 12px;
}
.restore {
    position: absolute;
    inset: 0 0 auto auto;
    color: var(--zj-muted);
}
.panel {
    display: grid;
    padding: 18px 5px 8px;
    gap: 16px;
    font-size: var(--zj-text-control);
}
.ranges {
    display: grid;
    gap: 12px;
}
.fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 20px;
}
.endpoint {
    display: flex;
    align-items: center;
    gap: 12px;
}
.endpoint .color-field {
    flex: 1;
}
@media (max-height: 760px) {
    .panel {
        gap: 8px;
        padding-block: 8px;
    }
    .fields,
    .ranges {
        row-gap: 8px;
    }
    .paired {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        column-gap: 20px;
    }
    .adjustments :deep(.tab-list button) {
        padding-block: 5px 8px;
    }
}
</style>
