<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { t } from '../../localization'
import { SegmentedControl, ZhijianIcons } from '../../ui'
import { palettes, type ThemeId } from './theme-catalog'
import { colorRoles, type Swatches } from './theme-colors'

const props = defineProps<{ selected: ThemeId; originals: Swatches }>()
const emit = defineEmits<{ choose: [id: ThemeId] }>()
const filter = ref('all')
const group = useId()
const catalog = useTemplateRef<HTMLElement>('catalog')
watch([catalog, () => props.selected, filter], () => {
    void nextTick(() => catalog.value?.querySelector('input:checked + .sample')?.scrollIntoView({ block: 'nearest' }))
})
const modes = computed(() =>
    (['all', 'light', 'dark'] as const).map((value) => ({
        value,
        label: t(`settings.look.${value}`),
    })),
)
const matches = computed(() =>
    palettes
        .filter(({ mode }) => filter.value === 'all' || filter.value === mode)
        .map((theme) => ({ ...theme, ...props.originals.get(theme.id)! })),
)
function request(item: ThemeId, event: Event) {
    const radio = event.currentTarget as HTMLInputElement
    emit('choose', item)
    // A pending draft may defer a radio change until the user confirms.
    void nextTick(() => {
        if (props.selected === item || !radio.isConnected) return
        radio.checked = false
        const selected = catalog.value?.querySelector<HTMLInputElement>(`input[value="${props.selected}"]`)
        if (selected) selected.checked = true
    })
}
</script>

<template>
    <aside class="library" :aria-label="t('settings.look.library')">
        <div class="tools">
            <h3>
                {{ t('settings.look.library') }} <small>{{ matches.length }}</small>
            </h3>
            <SegmentedControl v-model="filter" :label="t('settings.look.mode')" :options="modes" />
        </div>
        <div ref="catalog" class="catalog" role="radiogroup" :aria-label="t('settings.look.library')">
            <label v-for="item in matches" :key="item.id" class="option">
                <input
                    class="zj-choice-input"
                    type="radio"
                    :name="group"
                    :value="item.id"
                    :checked="selected === item.id"
                    :aria-label="item.no + ' ' + t(`settings.theme.${item.id}.label`)"
                    @change="request(item.id, $event)"
                />
                <span class="sample zj-choice-indicator">
                    <span class="land" :style="{ backgroundImage: item.image }">
                        <ZhijianIcons.CheckIcon v-if="selected === item.id" class="check" aria-hidden="true" />
                    </span>
                    <span class="line"
                        ><small>{{ item.no }}</small
                        ><span class="name" :title="t(`settings.theme.${item.id}.label`)">{{
                            t(`settings.theme.${item.id}.label`)
                        }}</span>
                        <span class="mode" :title="t(`settings.look.${item.mode}`)" aria-hidden="true">{{
                            item.mode === 'light' ? '☼' : '☾'
                        }}</span>
                    </span>
                    <span class="strip" aria-hidden="true"
                        ><i v-for="role in colorRoles" :key="role" :style="{ background: item.colors[role] }"
                    /></span>
                </span>
            </label>
        </div>
    </aside>
</template>

<style scoped>
.library {
    display: grid;
    min-height: 0;
    grid-template-rows: auto minmax(0, 1fr);
    background: color-mix(in srgb, var(--zj-surface) 45%, var(--zj-select-menu));
}
.tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    padding: 14px 18px 12px;
    gap: 10px;
}
.tools :deep(.segmented-control) {
    flex: 1 0 62%;
}
.tools :deep(.segment-option) {
    flex: 1;
}
.line {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
}
small,
.mode {
    color: var(--zj-muted);
}
h3 {
    margin: 0;
    font-size: var(--zj-text-subtitle);
}
h3 small {
    margin-left: 4px;
}
small {
    font-size: var(--zj-text-fine);
    font-variant-numeric: tabular-nums;
}
.catalog {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    padding: 5px 18px 18px;
    overflow: auto;
    align-content: start;
}
.option {
    position: relative;
    cursor: pointer;
    min-width: 0;
}
.sample {
    display: grid;
    scroll-margin-block: 5px;
    gap: 7px;
    padding: 6px;
    border-radius: 12px;
    background: var(--zj-select-menu);
    border: 1px solid var(--zj-border);
}
.sample:hover {
    border-color: var(--zj-muted);
}
input:checked + .sample {
    box-shadow: 0 0 0 1px var(--zj-focus);
    border-color: var(--zj-focus);
}
.name {
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
    font-size: var(--zj-text-control);
}
.mode {
    margin-inline-start: auto;
}
.land {
    display: flex;
    justify-content: flex-end;
    padding: 6px;
    aspect-ratio: 2.36;
    width: 100%;
    border-radius: 7px;
    background-size: 100% 100%;
}
.check {
    width: 19px;
    height: 19px;
    padding: 2px;
    color: var(--zj-button-primary-ink);
    background: var(--zj-button-primary-surface);
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--zj-select-menu);
}
.strip {
    display: flex;
    gap: 3px;
}
.strip i {
    height: 11px;
    border: 1px solid var(--zj-border);
    flex: 1;
    border-radius: 3px;
}
@media (forced-colors: active) {
    input:checked + .sample {
        border-color: Highlight;
    }
}
</style>
