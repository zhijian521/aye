<script setup lang="ts">
import { computed } from 'vue'
import type { NativeItem, ProjectWork } from '../../contracts/agent-projects'
import { ZhijianIcons } from '../../ui'
import { t } from '../../localization'
import MarkdownDocument from '../../shared/markdown/MarkdownDocument.vue'
import ReplyProgress from './ReplyProgress.vue'

const { item, review } = defineProps<{ item: ProjectWork; review?: 'activity' | 'changes' }>()
const emit = defineEmits<{ openLink: [url: string] }>()
const events = computed(() =>
    (item.nativeItems ?? []).filter((event) => review !== 'changes' || event.kind === 'fileChange'),
)
const running = computed(() => item.status === 'planning')
const waiting = computed(() => !review && running.value && events.value.at(-1)?.status !== 'inProgress')
const successful = (event: NativeItem) =>
    event.kind === 'commandExecution' && event.status === 'completed' && event.exitCode === 0
const rows = computed(() => {
    const result: { event: NativeItem; commands: NativeItem[] }[] = []
    for (const event of events.value) {
        const last = result.at(-1)
        if (!review && last && successful(last.event) && successful(event)) last.commands.push(event)
        else result.push({ event, commands: [event] })
    }
    return result
})
</script>

<template>
    <div class="native-log">
        <template v-for="{ event, commands } in rows" :key="event.id + event.kind">
            <template v-if="event.kind === 'agentMessage' || event.kind === 'plan'">
                <pre v-if="review">{{ event.output }}</pre>
                <MarkdownDocument
                    v-else-if="event.output"
                    :source="event.output"
                    class="native-message"
                    dir="auto"
                    :streaming="running && event.status === 'inProgress'"
                    handle-links
                    @open-link="emit('openLink', $event)"
                />
                <ReplyProgress v-else-if="running && event.status === 'inProgress'" />
            </template>
            <div v-else-if="event.kind === 'inspection'" class="inspection">
                {{ t('agent.native.inspect') }} <code :title="event.title">{{ event.title }}</code>
                <span v-if="event.status === 'failed'" class="unsuccessful">{{ t('agent.native.incomplete') }}</span>
            </div>
            <details v-else :open="review === 'changes' || (running && event.status === 'inProgress')">
                <summary>
                    <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                    <span v-if="commands.length > 1">{{ t('agent.native.commands', { count: commands.length }) }}</span>
                    <template v-else>
                        <span>{{
                            t(event.kind === 'commandExecution' ? 'agent.native.command' : 'agent.native.change')
                        }}</span>
                        <code :title="event.title">{{ event.title }}</code>
                        <span :class="{ unsuccessful: event.status === 'failed' || !!event.exitCode }">
                            {{
                                event.exitCode != null
                                    ? t('agent.work.exitCode', { code: event.exitCode })
                                    : event.status === 'completed'
                                      ? t('agent.native.done')
                                      : event.status === 'inProgress' && running
                                        ? t('agent.native.running')
                                        : t('agent.native.incomplete')
                            }}
                        </span>
                    </template>
                </summary>
                <div v-if="commands.length > 1" class="batch">
                    <details v-for="command in commands" :key="command.id">
                        <summary>
                            <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                            <code :title="command.title">{{ command.title }}</code>
                            <span>{{ t('agent.work.exitCode', { code: 0 }) }}</span>
                        </summary>
                        <pre v-if="command.output" tabindex="0">{{ command.output }}</pre>
                    </details>
                </div>
                <pre v-else-if="event.output" tabindex="0">{{ event.output }}</pre>
            </details>
        </template>
        <ReplyProgress v-if="waiting" />
        <p v-if="review === 'changes' && !events.length">{{ t('agent.native.noPatch') }}</p>
        <p v-if="!review && ['failed', 'timedOut', 'interrupted', 'cancelled'].includes(item.status)">
            {{ t('agent.native.interrupted') }}
        </p>
    </div>
</template>

<style scoped>
.native-log {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--zj-space-xs);
    min-inline-size: 0;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    overflow-wrap: anywhere;
}
.native-message {
    margin-block: var(--zj-space-xs);
    --md-padding: 0;
    --md-measure: 100%;
    --md-text: var(--zj-text-body);
}
details {
    min-inline-size: 0;
    border-radius: var(--zj-radius);
}
details[open],
summary:hover {
    background: var(--zj-control-track);
}
.inspection,
summary {
    display: flex;
    align-items: center;
    gap: var(--zj-space-sm);
    list-style: none;
    border-radius: inherit;
    padding: 5px 8px;
    line-height: 1.65;
}
summary {
    cursor: pointer;
}
summary::-webkit-details-marker {
    display: none;
}
summary > span,
.zj-icon {
    flex: none;
}
.zj-icon {
    inline-size: 14px;
    block-size: 14px;
}
details[open] > summary .zj-icon {
    transform: rotate(90deg);
}
.batch {
    padding-inline-start: 16px;
}
code {
    flex: 1;
    min-inline-size: 0;
    color: var(--zj-ink);
}
code,
pre {
    font-size: var(--zj-text-caption);
}
.inspection code,
details:not([open]) > summary code {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
pre {
    margin: 0;
    max-block-size: 14rem;
    padding: 8px 12px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 1.65;
    color: var(--zj-ink);
}
details pre {
    border-block-start: 1px solid var(--zj-border);
}
.unsuccessful {
    color: var(--zj-status-danger-ink);
}
p {
    margin: 0;
}
</style>
