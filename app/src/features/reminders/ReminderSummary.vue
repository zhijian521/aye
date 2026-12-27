<script setup lang="ts">
import { computed } from 'vue'
import { activeLocale, t } from '../../localization'
import { SurfacePanel, ZhijianIcons } from '../../ui'
import { clock, dateOf, shift } from './schedule'
import type { Reminders } from './reminders'

const { reminders, tasks } = defineProps<{ reminders: Reminders; tasks: number }>()
const emit = defineEmits<{ open: [tasks: boolean] }>()
const { entries, next, now, prefs } = reminders
const day = computed(() => dateOf(now.value))
const count = computed(() =>
    prefs.value.enabled ? entries.value.filter((x) => x.at && dateOf(x.at) === day.value).length : 0,
)
const kindLabel = computed(() => {
    const item = next.value
    if (!item) return ''
    return t(
        item.game ? 'reminders.game' : item.rule.kind === 'alarm' ? 'reminders.alarm' : `reminders.${item.rule.kind}`,
    )
})
const upcoming = computed(() => {
    const at = next.value?.at
    if (!at || !prefs.value.enabled) return
    const date = dateOf(at)
    let label = ''
    if (date !== day.value) {
        label =
            date === shift(day.value, 1)
                ? t('reminders.tomorrow')
                : new Date(at).toLocaleDateString(activeLocale.value, { month: 'short', day: 'numeric' })
    }
    return { time: clock(at), label }
})
</script>

<template>
    <SurfacePanel
        v-if="tasks || upcoming"
        variant="glass"
        class="summary"
        as="section"
        :aria-label="t('reminders.summary')"
    >
        <div class="summary-label">{{ t('reminders.summary') }}</div>
        <button v-if="upcoming && next" class="upcoming" type="button" :title="next.name" @click="emit('open', false)">
            <span class="upcoming-label">
                {{ kindLabel }}
                <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
            </span>
            <span class="upcoming-time">
                <span v-if="upcoming.label">{{ upcoming.label }}</span>
                <time :datetime="upcoming.time">{{ upcoming.time }}</time>
            </span>
            <span class="upcoming-name">{{ next.name }}</span>
        </button>
        <div class="summary-counts">
            <button type="button" @click="emit('open', false)">
                <ZhijianIcons.AlarmClockIcon class="zj-icon" aria-hidden="true" />{{
                    t('reminders.remaining', { count })
                }}
            </button>
            <button type="button" @click="emit('open', true)">
                <ZhijianIcons.CalendarCheckIcon class="zj-icon" aria-hidden="true" />{{
                    t('reminders.todos', { count: tasks })
                }}
            </button>
        </div>
    </SurfacePanel>
</template>

<style scoped>
.summary {
    align-self: end;
    --zj-panel-padding: 10px 9px 6px;
    --zj-panel-radius: 14px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 5px;
    container: summary / inline-size;
}
.summary-label {
    padding-inline: 5px;
    color: var(--zj-ink);
    font-size: var(--zj-text-body);
}
.summary-counts {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    padding-block-start: 4px;
    border-block-start: 1px solid var(--zj-border);
}
button {
    background: transparent;
    padding: 6px 2px;
    border: 0;
    border-radius: var(--zj-control-radius-inner);
    font: inherit;
    font-size: var(--zj-text-caption);
    color: var(--zj-ink);
    cursor: pointer;
    min-width: 0;
}
button:hover {
    background: var(--zj-row-hover);
}
.summary-counts button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
    text-wrap: balance;
}
.zj-icon {
    inline-size: 15px;
    block-size: 15px;
    flex: none;
}
.upcoming {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px;
    text-align: start;
    padding: 3px 5px 5px;
}
.upcoming-label {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--zj-muted);
}
.upcoming-time {
    grid-area: 1 / 1;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 5px;
    color: color-mix(in srgb, var(--zj-control-on) 65%, var(--zj-ink));
}
.upcoming-time time {
    font-size: calc(var(--zj-text-heading) + 6px);
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
}
.upcoming-name {
    grid-column: 1 / -1;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    font-size: var(--zj-text-control);
    line-height: 1.4;
}
@container summary (width < 9em) {
    .summary-counts button,
    .upcoming-label {
        font-size: var(--zj-text-fine);
    }
    .upcoming-label .zj-icon {
        display: none;
    }
    .summary-counts button {
        padding-inline: 0;
        gap: 2px;
    }
}
</style>
