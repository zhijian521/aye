<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { LocalCopy, LocalCopyPreview } from '../../../contracts/assistant-backup'
import { t, type MessageKey } from '../../../localization'
import { Button, Dialog, InlineNotice, SurfacePanel } from '../../../ui'
import { ArchiveIcon } from '../../../ui/icons'
import { spaceKey } from '../preferences'

const props = defineProps<{ source: LocalCopy; auto?: boolean }>()
const emit = defineEmits<{ copied: [] }>()
const preview = shallowRef<LocalCopyPreview>()
const open = ref(false)
const busy = ref(false)
const failed = ref<MessageKey>()
const copied = ref(false)
let live = true
const rows = computed(() => {
    const data = preview.value
    if (!data) return []
    const counts = [
        [t('nav.characters'), data.characters],
        [t('fantasy.sync.history'), data.history],
        [t('nav.goals'), data.goals],
        [t('nav.earnings'), data.earnings],
        [t('fantasy.localCopy.sessions'), data.sessions],
        [t('fantasy.localCopy.presets'), data.presets],
        [t('fantasy.localCopy.quotes'), data.prices],
        [t('nav.warehouse'), data.warehouse],
        [t('nav.accounts'), data.accounts],
        [t('fantasy.localCopy.items'), data.items],
        [t('fantasy.localCopy.roles'), data.roles],
        [t('fantasy.localCopy.stock'), data.stock],
    ].filter(([, n]) => !!n)
    return counts.length ? counts : [[t('fantasy.localCopy.settings'), 1]]
})
const key = spaceKey('aye.fantasy.copyPrompt', props.source.spaceId)
function copyError(cause: unknown, confirming = false): MessageKey {
    switch (cause instanceof Error ? cause.message : cause) {
        case 'session-changed':
            return 'fantasy.localCopy.session'
        case 'data-changed':
            return 'fantasy.localCopy.changed'
        case 'unsupported-schema':
            return 'fantasy.localCopy.schema'
        case 'invalid-backup':
            return 'fantasy.localCopy.invalid'
        default:
            return confirming ? 'fantasy.localCopy.failed' : 'fantasy.localCopy.readFailed'
    }
}
async function check() {
    if (busy.value) return
    busy.value = true
    preview.value = undefined
    try {
        const data = await props.source.request()
        if (!live) return
        if (props.auto && !open.value && document.querySelector('dialog[open]')) return
        failed.value = undefined
        preview.value = data ?? undefined
        open.value = !!data || !props.auto
    } catch (cause) {
        if (!live || (props.auto && !open.value && document.querySelector('dialog[open]'))) return
        failed.value = copyError(cause)
        open.value = true
    } finally {
        busy.value = false
    }
}
async function copy() {
    if (!preview.value || preview.value.active || busy.value) return
    busy.value = true
    try {
        await props.source.request(preview.value.token)
        if (!live) return
        open.value = false
        copied.value = true
        emit('copied')
    } catch (cause) {
        if (!live) return
        failed.value = copyError(cause, true)
        preview.value = undefined
    } finally {
        busy.value = false
    }
}
function remember() {
    if (!props.auto || !live) return
    try {
        // 关闭报错后本次不再自动打扰，仍可从助手设置随时重试。
        const storage = failed.value ? sessionStorage : localStorage
        storage.setItem(key, 'seen')
    } catch {
        /* 偏好写入失败时仍能从设置再次复制。 */
    }
}
onMounted(() => {
    if (!props.auto) return
    try {
        if (localStorage.getItem(key) || sessionStorage.getItem(key)) return
    } catch {
        /* 仅影响首次引导。 */
    }
    void check()
})
onBeforeUnmount(() => {
    live = false
})
</script>
<template>
    <Button v-if="!auto && !copied" size="sm" :loading="busy && !open" @click="check">
        <template #icon><ArchiveIcon class="zj-icon" aria-hidden="true" /></template>
        {{ t('fantasy.localCopy.title') }}
    </Button>
    <span v-if="copied && !auto" role="status">{{ t('fantasy.localCopy.done') }}</span>
    <Dialog
        v-model:open="open"
        :title="t('fantasy.localCopy.title')"
        :description="t('fantasy.localCopy.subject', { name: '@' + source.username })"
        :close-label="t('common.closeDialog')"
        :dismissible="!busy"
        @closed="remember"
    >
        <InlineNotice v-if="failed" tone="danger" role="alert">{{ t(failed) }}</InlineNotice>
        <template v-else-if="preview">
            <SurfacePanel variant="raised" class="copy-preview">
                <dl>
                    <div v-for="[label, count] in rows" :key="label">
                        <dt>{{ label }}</dt>
                        <dd>{{ count }}</dd>
                    </div>
                </dl>
            </SurfacePanel>
            <InlineNotice v-if="preview.active" tone="warning">{{ t('fantasy.localCopy.active') }}</InlineNotice>
        </template>
        <p v-else-if="!busy">{{ t('fantasy.localCopy.empty') }}</p>
        <template #footer
            ><div class="copy-actions">
                <Button :disabled="busy" @click="open = false">{{
                    t(preview && !preview.active ? 'fantasy.localCopy.later' : 'common.cancel')
                }}</Button>
                <Button v-if="failed" variant="primary" :loading="busy" @click="check">{{ t('common.retry') }}</Button>
                <Button v-else-if="preview && !preview.active" variant="primary" :loading="busy" @click="copy">{{
                    t('fantasy.localCopy.confirm')
                }}</Button>
            </div></template
        >
    </Dialog>
</template>
<style scoped>
.copy-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    width: 100%;
}
.copy-preview {
    --zj-panel-padding: 16px 20px;
}
dl {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 28px;
    margin: 0;
}
dl div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}
dt {
    color: var(--zj-muted);
    font-size: var(--zj-text-control);
}
dd {
    margin: 0;
    color: var(--zj-focus);
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
}
</style>
