<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue'
import { t } from '../../localization'
import {
    Button,
    ConfirmDialog,
    Dialog,
    IconButton,
    InlineNotice,
    PageHeading,
    SurfacePanel,
    Switch,
    ZhijianIcons,
    vTooltip,
} from '../../ui'
import ReminderCard from './ReminderCard.vue'
import { dateOf } from './schedule'
import type { ReminderItem, Reminders } from './reminders'

const { reminders: center, desktop, pet } = defineProps<{ reminders: Reminders; desktop: boolean; pet?: boolean }>()
const { storage, next, entries, editor, now, prefs, issue, gameError, permissionError } = center
const { ready, error, syncError, conflict, syncing } = storage
const settings = ref(false)
const removing = shallowRef<ReminderItem>()
const categoriesRoot = useTemplateRef<HTMLElement>('categoriesRoot')
const options = [
    { key: 'enabled', icon: ZhijianIcons.AlarmClockIcon },
    { key: 'voice', icon: ZhijianIcons.MegaphoneIcon },
    { key: 'system', icon: ZhijianIcons.UpdatesIcon },
] as const
const today = computed(() => dateOf(now.value))
const categories = ['alarm', 'task', 'habit', 'game', 'off'] as const
const titles = {
    alarm: 'reminders.alarms',
    task: 'reminders.tasks',
    habit: 'reminders.habits',
    game: 'reminders.games',
    off: 'reminders.off',
} as const
const kind = (item: ReminderItem) => (item.game ? 'game' : item.rule.kind)
const groups = computed(() =>
    categories
        .map((id) => ({
            id,
            title: t(titles[id]),
            rows: entries.value.filter((item) => (item.at ? kind(item) : 'off') === id),
        }))
        .filter((group) => group.rows.length),
)
function resetSwitch(event: Event, saved: boolean) {
    if (event.target instanceof HTMLInputElement) event.target.checked = saved
}
async function toggle(item: ReminderItem) {
    const focused = document.activeElement
    const restore = focused?.closest('[data-rule]')?.getAttribute('data-rule') === item.rule.id
    if (!(await center.act(item, 'toggle')) || !restore || editor.value) return
    await nextTick()
    if (document.activeElement === document.body) {
        // Switching categories replaces the original card, so keep keyboard focus on its switch.
        categoriesRoot.value
            ?.querySelector<HTMLInputElement>(`[data-rule="${CSS.escape(item.rule.id)}"] [role=switch]`)
            ?.focus()
    }
}
function edit(item: ReminderItem) {
    editor.value = { item }
}
async function remove() {
    if (!removing.value) return
    try {
        await center.remove(removing.value)
        removing.value = undefined
    } catch {
        issue.value = t('reminders.writeFailed')
    }
}
</script>

<template>
    <div class="reminders">
        <PageHeading :title="t('reminders.title')">
            <template #actions>
                <IconButton
                    v-if="next"
                    v-tooltip="t('reminders.preview')"
                    :label="t('reminders.preview')"
                    :icon="ZhijianIcons.PlayIcon"
                    @click="center.preview(next)"
                />
                <IconButton
                    v-tooltip="t('reminders.settings')"
                    :label="t('reminders.settings')"
                    :icon="ZhijianIcons.SettingsIcon"
                    @click="settings = true"
                />
                <Button variant="primary" :disabled="!ready" @click="center.commands.create()">
                    <template #icon><ZhijianIcons.PlusIcon class="zj-icon" /></template>{{ t('fantasy.alarms.add') }}
                </Button>
            </template>
        </PageHeading>
        <InlineNotice v-if="issue || error || syncError || gameError || permissionError" role="alert" tone="warning">
            {{ issue || error || syncError || gameError || permissionError }}
            <template #actions>
                <Button
                    v-if="!ready || syncError || issue === t('reminders.migration')"
                    size="sm"
                    @click="!ready ? storage.load() : syncError ? storage.sync() : center.migrate()"
                    >{{ t('reminders.retry') }}</Button
                >
                <Button v-else-if="!gameError" size="sm" @click="issue = error = permissionError = ''">{{
                    t('reminders.clearNotice')
                }}</Button>
            </template>
        </InlineNotice>
        <InlineNotice v-if="conflict" role="alert" tone="warning">
            {{ t('reminders.localConflict') }}
            <template #actions>
                <Button size="sm" :disabled="syncing" @click="storage.sync('local')">{{
                    t('reminders.localChoice')
                }}</Button>
                <Button size="sm" :disabled="syncing" @click="storage.sync('cloud')">{{
                    t('reminders.remoteChoice')
                }}</Button>
            </template>
        </InlineNotice>
        <InlineNotice v-if="!prefs.enabled" tone="warning">{{ t('reminders.disabled') }}</InlineNotice>
        <SurfacePanel v-if="ready && !groups.length" variant="raised" class="empty">
            <ZhijianIcons.AlarmClockIcon class="zj-icon" />
            <span>{{ t('reminders.empty') }}</span>
            <Button size="sm" @click="center.commands.create()">{{ t('fantasy.alarms.emptyAction') }}</Button>
        </SurfacePanel>
        <div v-if="groups.length" ref="categoriesRoot" class="categories">
            <section v-for="group in groups" :key="group.id" :aria-label="group.title" :data-count="group.rows.length">
                <h2>
                    {{ group.title }} <span>{{ group.rows.length }}</span>
                </h2>
                <div role="list" class="cards" :aria-label="group.title">
                    <div role="listitem" v-for="item in group.rows" :key="item.rule.id" :data-rule="item.rule.id">
                        <ReminderCard
                            :item="item"
                            :kind="kind(item)"
                            :now="now"
                            :today="today"
                            @toggle="toggle(item)"
                            @edit="edit(item)"
                            @remove="removing = item"
                            @activity="center.activity($event)"
                            @act="center.act(item, $event)"
                        />
                    </div>
                </div>
            </section>
        </div>
        <ConfirmDialog
            v-if="removing"
            :open="true"
            :close-label="t('common.closeDialog')"
            :cancel-label="t('common.cancel')"
            :title="t(removing.source || removing.game ? 'reminders.remove' : 'fantasy.alarms.delete')"
            :description="
                t(removing.source ? 'reminders.removeLinked' : 'reminders.removeHint', { name: removing.name })
            "
            :confirm-label="t('common.confirmDelete')"
            :error="issue || error"
            @update:open="!$event && (removing = undefined)"
            @confirm="remove"
        />
        <Dialog v-model:open="settings" :title="t('reminders.settings')" :close-label="t('common.closeDialog')">
            <div class="settings">
                <div
                    v-for="option in options.filter((o) => o.key !== 'system' || (desktop && !pet))"
                    :key="option.key"
                    class="preference"
                >
                    <component :is="option.icon" class="zj-icon" aria-hidden="true" />
                    <Switch
                        :model-value="prefs[option.key]"
                        :label="t(`reminders.${option.key}`)"
                        @change="resetSwitch($event, prefs[option.key])"
                        @update:model-value="center.preferences({ [option.key]: $event })"
                    />
                </div>
                <small v-if="pet" class="pet-hint">{{ t('reminders.pet') }}</small>
                <small>{{ t('reminders.running') }}</small>
            </div>
        </Dialog>
    </div>
</template>

<style scoped>
.reminders {
    display: grid;
    align-content: start;
    gap: var(--zj-space-md);
    container-type: inline-size;
}
.settings {
    display: grid;
    gap: 5px;
}
.preference {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 4px;
}
.preference > .zj-icon {
    color: var(--zj-muted);
}
.preference :deep(.switch-field) {
    flex: 1;
    grid-template-columns: minmax(0, 1fr) auto;
}
.preference :deep(.switch-label) {
    grid-area: 1 / 1;
}
.settings small {
    padding: 8px 4px 0;
}
.settings .pet-hint {
    padding: 10px 12px;
    background: var(--zj-control-track);
    border-radius: var(--zj-control-radius-inner);
    color: var(--zj-ink);
}
.empty {
    display: grid;
    gap: var(--zj-space-md);
}
.empty {
    padding-block: 44px;
    justify-items: center;
}
.empty .zj-icon {
    inline-size: 32px;
    block-size: 32px;
    color: var(--zj-button-primary-surface);
}
h2 {
    margin: 0;
    font-weight: 400;
    font-size: var(--zj-text-body);
}
h2 {
    display: flex;
    gap: 7px;
    align-items: center;
    margin: 4px 0 10px 2px;
}
h2 span {
    font-size: var(--zj-text-caption);
    color: var(--zj-muted);
}
.categories {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 242px), 1fr));
    gap: var(--zj-space-lg) var(--zj-space-md);
}
.categories section {
    grid-column: 1 / -1;
    display: grid;
    grid-template-rows: auto 1fr;
    min-width: 0;
}
.categories section[data-count='1'] {
    grid-column: span 1;
}
@container (min-width: 500px) {
    .categories section[data-count='2'] {
        grid-column: span 2;
    }
}
@container (min-width: 760px) {
    .categories section[data-count='3'] {
        grid-column: span 3;
    }
}
@container (min-width: 1020px) {
    .categories section[data-count='4'] {
        grid-column: span 4;
    }
}
.cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 242px), 1fr));
    gap: var(--zj-space-md);
}
.cards > div {
    min-inline-size: 0;
}
small {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    overflow-wrap: anywhere;
}
@media (max-height: 700px) {
    .categories {
        row-gap: var(--zj-space-md);
    }
    h2 {
        margin-block: 2px 7px;
    }
}
</style>
