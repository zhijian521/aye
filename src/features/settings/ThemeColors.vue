<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '../../localization'
import { Button, ZhijianIcons } from '../../ui'
import { colorRoles, foreground, scale, tint, type Colors, type Role } from './theme-colors'
import ThemeColorField from './ThemeColorField.vue'
import ThemeSlider from './ThemeSlider.vue'

const props = defineProps<{ original: Colors }>()
const edits = defineModel<Partial<Colors>>({ required: true })
const active = ref<Role>('accent')
const colors = computed(() => ({ ...props.original, ...edits.value }))
const value = computed(() => colors.value[active.value])
const steps = computed(() => scale(props.original[active.value]))
const base = ref(value.value)
const amount = ref(0)
const track = computed(
    () => `linear-gradient(to right, ${tint(base.value, -0.9)}, ${base.value}, ${tint(base.value, 0.9)})`,
)
const copy = ref<'copied' | 'copyFailed'>()

function sync() {
    amount.value = 0
    base.value = value.value
    copy.value = undefined
}
watch([active, () => props.original], sync)
watch(value, () => {
    if (value.value !== tint(base.value, amount.value / 100)) sync()
    copy.value = undefined
})

function update(color: string, shade = 0) {
    const next = { ...edits.value }
    if (color === props.original[active.value]) delete next[active.value]
    else next[active.value] = color
    edits.value = next
    amount.value = shade
    if (!shade) base.value = color
}
async function copyHex() {
    const color = value.value
    try {
        await navigator.clipboard.writeText(color)
        if (value.value === color) copy.value = 'copied'
    } catch {
        copy.value = 'copyFailed'
    }
}
</script>

<template>
    <div class="color-editor">
        <div class="chips">
            <button
                v-for="role in colorRoles"
                :key="role"
                type="button"
                :aria-pressed="active === role"
                :title="colors[role]"
                :aria-label="t('settings.look.edit', { role: t(`settings.look.${role}`) })"
                @click="active = role"
            >
                <i :style="{ backgroundColor: colors[role], color: foreground(colors[role]) }">
                    <ZhijianIcons.CheckIcon v-if="active === role" class="zj-icon" aria-hidden="true" />
                </i>
                <span
                    >{{ t(`settings.look.${role}`)
                    }}<sup v-if="edits[role]" :title="t('settings.look.changed')"> •</sup></span
                >
            </button>
        </div>
        <div class="scale" role="group" :aria-label="t('settings.look.levels')">
            <button
                v-for="item in steps"
                :key="item.step"
                type="button"
                :aria-pressed="item.hex === value"
                :title="item.original ? t('settings.look.original') + ' ' + item.hex : item.hex"
                :style="{ backgroundColor: item.hex, color: foreground(item.hex) }"
                :aria-label="item.step + ' ' + item.hex"
                @click="update(item.hex)"
            >
                {{ item.step }}
            </button>
        </div>
        <div class="adjust">
            <ThemeColorField
                :model-value="value"
                :label="t('settings.look.chooseColor')"
                :hex-label="t('settings.look.hex')"
                @update:model-value="update"
            >
                <Button size="sm" variant="ghost" :aria-label="t('settings.look.copy')" @click="copyHex">
                    <span role="status">{{
                        t(copy === 'copied' ? 'settings.look.copied' : 'settings.look.copy')
                    }}</span>
                </Button>
            </ThemeColorField>
            <ThemeSlider
                :model-value="amount"
                :label="t('settings.look.shade')"
                :min="-90"
                :max="90"
                :track="track"
                :reset-label="t('settings.look.reset')"
                @reset="update(original[active])"
                @update:model-value="update(tint(base, $event / 100), $event)"
            />
        </div>
        <small v-if="copy === 'copyFailed'" role="status">{{ t('settings.look.copyFailed') }}</small>
    </div>
</template>

<style scoped>
.color-editor {
    display: grid;
    gap: 20px;
}
.chips,
.scale {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 10px;
}
.chips button,
.scale button {
    min-width: 0;
    padding: 0;
    font-size: var(--zj-text-caption);
    background: none;
    border: none;
    border-radius: 8px;
}
.chips button {
    display: grid;
    align-content: start;
    gap: 7px;
    overflow-wrap: anywhere;
    color: var(--zj-muted);
}
.chips i {
    display: grid;
    place-items: center;
    height: 38px;
    border-radius: 8px;
    border: 1px solid var(--zj-border);
}
.chips button:is(:hover, [aria-pressed='true']) {
    color: var(--zj-ink);
}
.chips button:hover i {
    border-color: var(--zj-focus);
}
.chips [aria-pressed='true'] i,
.scale [aria-pressed='true'] {
    outline: 2px solid var(--zj-focus);
    outline-offset: 2px;
}
.chips span {
    position: relative;
    justify-self: center;
}
sup {
    position: absolute;
    inset: 0 auto auto 100%;
    color: var(--zj-focus);
}
.scale {
    grid-template-columns: repeat(11, minmax(0, 1fr));
    gap: 2px;
}
.scale button {
    min-height: 36px;
    font-variant-numeric: tabular-nums;
    border-radius: 2px;
}
.scale button:first-child {
    border-start-start-radius: 9px;
    border-end-start-radius: 9px;
}
.scale button:last-child {
    border-start-end-radius: 9px;
    border-end-end-radius: 9px;
}
.scale button:is(:hover, :focus-visible) {
    box-shadow: inset 0 0 0 2px currentColor;
}
.scale [aria-pressed='true'] {
    position: relative;
    border-radius: 6px;
    box-shadow: 0 0 0 2px var(--zj-dialog-surface, var(--zj-select-menu));
}
.adjust {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px 28px;
}
.adjust .color-field {
    flex: none;
}
.adjust .slider {
    flex: 1 0 17em;
}
@container appearance-panel (width < 42em) {
    .chips {
        grid-template-columns: repeat(4, minmax(0, 1fr));
    }
}
@media (max-height: 760px) {
    .color-editor {
        gap: 10px;
    }
    .chips button {
        gap: 3px;
    }
    .chips i,
    .scale button {
        height: 28px;
        min-height: 28px;
    }
}
@media (forced-colors: active) {
    .chips i,
    .scale button {
        forced-color-adjust: none;
    }
    .chips [aria-pressed='true'] i,
    .scale [aria-pressed='true'] {
        outline-color: Highlight;
    }
}
</style>
