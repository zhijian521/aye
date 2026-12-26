<script setup lang="ts">
import { computed, ref, watch, type ObjectDirective } from 'vue'
import { projectDirectoryLabel } from './project-directory'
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
const progress = computed(() => item.nativeProgress)
const following = new WeakSet<HTMLElement>()
const vFollowOutput: ObjectDirective<HTMLElement, boolean> = {
    mounted(el, { value }) {
        if (value) el.scrollTop = el.scrollHeight
    },
    beforeUpdate(el, { value }) {
        if (value && el.scrollHeight - el.clientHeight - el.scrollTop <= 2) following.add(el)
        else following.delete(el)
    },
    updated(el) {
        if (following.has(el)) el.scrollTop = el.scrollHeight
    },
}
const now = ref(Date.now())
watch(
    () => !review && running.value && progress.value?.startedAt,
    (start, _, cleanup) => {
        if (!start) return
        now.value = Date.now()
        const timer = setInterval(() => {
            now.value = Date.now()
        }, 1000)
        cleanup(() => clearInterval(timer))
    },
    { immediate: true },
)
const elapsed = computed(() => {
    const seconds = Math.max(0, Math.floor(now.value / 1000) - (progress.value?.startedAt ?? 0))
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
})
const files = computed(() => {
    const grouped = new Map<string, NativeItem[]>()
    if (review !== 'changes') return grouped
    const base = projectDirectoryLabel(item.directory).replaceAll('\\', '/').replace(/\/?$/, '/')
    for (const event of events.value) {
        const path = projectDirectoryLabel(event.title).replaceAll('\\', '/')
        const name = (path.startsWith(base) ? path.slice(base.length) : path) || t('agent.native.change')
        const list = grouped.get(name) ?? []
        list.push(event)
        grouped.set(name, list)
    }
    return grouped
})
function diffLines(patch: string) {
    return patch.split('\n').map((line) => ({
        text: line,
        tone: /^(@@|\+\+\+ |--- )/.test(line)
            ? 'header'
            : line.startsWith('+')
              ? 'added'
              : line.startsWith('-')
                ? 'removed'
                : '',
    }))
}
const waiting = computed(
    () => !review && running.value && !progress.value?.compacting && events.value.at(-1)?.status !== 'inProgress',
)
const successful = (event: NativeItem) =>
    event.kind === 'commandExecution' && event.status === 'completed' && event.exitCode === 0
function fileName(title: string) {
    const path = projectDirectoryLabel(title)
    return /^(?:[a-z]:[\\/]|\/(?!\/)|\\\\)/i.test(path) ? path.split(/[\\/]/).at(-1) || path : title
}
function inspectionLabels(items: NativeItem[]) {
    const counts = new Map<string, number>()
    for (const { title } of items) counts.set(title, (counts.get(title) ?? 0) + 1)
    const names = new Set<string>()
    const duplicates = new Set<string>()
    for (const title of counts.keys()) {
        const name = fileName(title)
        if (names.has(name)) duplicates.add(name)
        names.add(name)
    }
    return Array.from(counts, ([title, count]) => {
        const name = fileName(title)
        if (!duplicates.has(name)) return { title, count, label: name }
        const parts = projectDirectoryLabel(title).split(/[\\/]/)
        const peers = Array.from(counts.keys()).filter((other) => other !== title && fileName(other) === name)
        for (let size = 2; size < parts.length; size++) {
            const label = parts.slice(-size).join('/')
            if (peers.every((peer) => projectDirectoryLabel(peer).split(/[\\/]/).slice(-size).join('/') !== label))
                return { title, count, label }
        }
        return { title, count, label: projectDirectoryLabel(title) }
    })
}
const rows = computed(() => {
    const result: { event: NativeItem; commands: NativeItem[] }[] = []
    if (review === 'changes') return []
    for (const event of events.value) {
        const last = result.at(-1)
        if (
            !review &&
            last &&
            ((successful(last.event) && successful(event)) ||
                (event.kind === 'inspection' &&
                    last.event.kind === 'inspection' &&
                    event.status === 'completed' &&
                    last.event.status === 'completed'))
        )
            last.commands.push(event)
        else result.push({ event, commands: [event] })
    }
    return result.map((row) => ({
        ...row,
        labels: row.event.kind === 'inspection' ? inspectionLabels(row.commands) : [],
    }))
})
</script>

<template>
    <div class="native-log">
        <p v-if="progress?.omitted">{{ t('agent.native.omitted', { count: progress.omitted }) }}</p>
        <template v-if="files.size">
            <p>{{ t('agent.native.patches', { count: files.size }) }} · {{ t('agent.native.patchHint') }}</p>
            <details v-for="[path, changes] in files" :key="path" open class="patch">
                <summary>
                    <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                    <code class="path" :title="path">{{ path }}</code>
                    <span v-if="changes.length > 1">× {{ changes.length }}</span>
                </summary>
                <div v-for="change in changes" :key="change.id">
                    <p v-if="change.status !== 'completed'" class="unsuccessful">
                        {{
                            t(
                                change.status === 'inProgress' && running
                                    ? 'agent.native.running'
                                    : 'agent.native.incomplete',
                            )
                        }}
                    </p>
                    <pre v-if="change.output" tabindex="0" :aria-label="path"><span
                        v-for="(line, index) in diffLines(change.output)" :key="index" :class="line.tone"
                    >{{ line.text }}</span></pre>
                    <p v-else>{{ t('agent.native.noDiff') }}</p>
                    <p v-if="change.truncated">{{ t('agent.native.truncated') }}</p>
                </div>
            </details>
        </template>
        <template v-for="{ event, commands, labels } in rows" :key="event.id + event.kind">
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
            <div v-else-if="review && event.kind === 'inspection'" class="inspection">
                {{ t('agent.native.inspect') }} <span class="path">{{ event.title }}</span>
                <span v-if="event.status !== 'completed'" class="unsuccessful">{{
                    t(event.status === 'inProgress' && running ? 'agent.native.running' : 'agent.native.incomplete')
                }}</span>
            </div>
            <details v-else-if="event.kind === 'inspection'" class="inspection-group">
                <summary>
                    <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                    <span>{{ t('agent.native.inspect') }}</span>
                    <span class="labels">
                        <span v-for="entry in labels.slice(0, 3)" :key="entry.title" :title="entry.title">
                            <bdi>{{ entry.label }}</bdi><small v-if="entry.count > 1">×{{ entry.count }}</small>
                        </span>
                        <small v-if="labels.length > 3">+{{ labels.length - 3 }}</small>
                    </span>
                    <span v-if="event.status !== 'completed'" :class="{ unsuccessful: event.status === 'failed' }">{{
                        t(event.status === 'inProgress' && running ? 'agent.native.running' : 'agent.native.incomplete')
                    }}</span>
                </summary>
                <ol>
                    <li v-for="entry in commands" :key="entry.id" class="path">{{ entry.title }}</li>
                </ol>
            </details>
            <details v-else :open="running && event.status === 'inProgress'">
                <summary>
                    <ZhijianIcons.ChevronRightIcon class="zj-icon" aria-hidden="true" />
                    <span v-if="commands.length > 1">{{ t('agent.native.commands', { count: commands.length }) }}</span>
                    <template v-else>
                        <span>{{
                            t(event.kind === 'commandExecution' ? 'agent.native.command' : 'agent.native.change')
                        }}</span>
                        <code :title="event.title" :class="{ path: event.kind === 'fileChange' }">{{
                            event.kind === 'fileChange' ? fileName(event.title) : event.title
                        }}</code>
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
                        <p v-if="command.truncated">{{ t('agent.native.truncated') }}</p>
                    </details>
                </div>
                <pre
                    v-else-if="event.output"
                    v-follow-output="running && event.status === 'inProgress' && event.kind === 'commandExecution'"
                    tabindex="0"
                    >{{ event.output }}</pre>
            </details>
            <p v-if="event.truncated && commands.length === 1">{{ t('agent.native.truncated') }}</p>
        </template>
        <ReplyProgress v-if="waiting" />
        <div v-if="progress && review !== 'changes'" class="progress">
            <span v-if="running && !review">{{ t('agent.native.running') }} {{ elapsed }}</span>
            <span v-if="progress.compacting && running" role="status">{{ t('agent.native.compacting') }}</span>
            <span v-else-if="progress.compactions">{{
                t('agent.native.compactions', { count: progress.compactions })
            }}</span>
            <span v-if="progress.requests">{{ t('agent.native.requests', { count: progress.requests }) }}</span>
            <span v-if="progress.inputTokens != null">{{
                t('agent.native.context', {
                    used: progress.inputTokens.toLocaleString(),
                    window: progress.window.toLocaleString(),
                })
            }}</span>
        </div>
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
    font-size: var(--zj-text-control);
    overflow-wrap: anywhere;
}
.progress {
    display: flex;
    flex-wrap: wrap;
    gap: var(--zj-space-sm);
    font-variant-numeric: tabular-nums;
}
.patch pre {
    padding-inline: 0;
    max-block-size: 24rem;
}
.patch pre span {
    display: block;
    padding-inline: 8px;
    min-block-size: 1lh;
    border-inline-start: 2px solid transparent;
}
.patch .added {
    border-color: var(--zj-status-success-ink);
    background: color-mix(in srgb, var(--zj-status-success-ink) 10%, transparent);
}
.patch .removed {
    border-color: var(--zj-status-danger-ink);
    background: color-mix(in srgb, var(--zj-status-danger-ink) 10%, transparent);
}
.patch .header {
    color: var(--zj-muted);
}
.patch p {
    padding: var(--zj-space-xs) var(--zj-space-sm);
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
    font-family: 'Cascadia Mono', Consolas, var(--zj-font, system-ui), monospace;
    font-size: var(--zj-text-control);
}
.path {
    font-family: inherit;
    color: var(--zj-ink);
    user-select: text;
}
.inspection-group ol {
    padding: 0 var(--zj-space-md) var(--zj-space-sm) 3rem;
    margin: 0;
    line-height: 1.8;
}
.path::marker,
small {
    color: var(--zj-muted);
    font-size: var(--zj-text-caption);
    font-variant-numeric: tabular-nums;
}
summary > .labels,
.labels > span {
    display: flex;
    min-inline-size: 0;
    align-items: center;
    gap: var(--zj-space-xs);
}
summary > .labels {
    flex: 1;
}
.labels > span {
    padding: 1px 7px;
    background: var(--zj-control-track);
    border-radius: var(--zj-radius);
    color: var(--zj-ink);
}
.labels bdi,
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
