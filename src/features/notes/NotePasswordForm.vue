<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import { t } from '../../localization'
import { Button, InlineNotice, SegmentedControl, TextField, ZhijianIcons } from '../../ui'
import { protection, type RecoveryScope, type UnlockDuration } from './note-encryption'
import { blockedUntil, deviceStatus, scheduleDeviceRecovery } from './note-protection'
import NotePinField from './NotePinField.vue'

const props = defineProps<{
    mode: 'unlock' | 'set' | 'change' | 'remove'
    duration: UnlockDuration
    sealed: string
    scope: RecoveryScope
    recovered?: boolean
    apply: (current: string, password: string | null, duration: UnlockDuration, forgot?: boolean) => Promise<void>
}>()
const emit = defineEmits<{ cancel: [] }>()
const password = ref('')
const confirm = ref('')
const current = ref('')
const choice = ref<string>(props.duration)
const error = ref('')
const busy = ref(false)
const form = useTemplateRef('form')
const creating = computed(() => props.mode === 'set' || props.mode === 'change')
const labels = { set: 'notes.encrypt', change: 'notes.changePassword', remove: 'notes.removePassword' } as const
const durations = computed(() => [
    { value: 'once', label: t('notes.once') },
    { value: '15', label: t('notes.minutes', { count: 15 }) },
    { value: '30', label: t('notes.minutes', { count: 30 }) },
])

const info = computed(() => protection(props.sealed))
const forgot = ref(false)
const now = ref(Date.now())
const until = ref(0)
const readyAt = ref<number>()
const seconds = computed(() => Math.max(0, Math.ceil((until.value - now.value) / 1000)))
const unsupported = computed(() => props.mode === 'unlock' && info.value.kind === 'unsupported')
const disabled = computed(() => unsupported.value || busy.value || seconds.value > 0)
const device = computed(() => info.value.kind === 'device' && props.scope === 'device')
const account = computed(() => info.value.kind === 'account' && props.scope === 'account')
const needsCurrent = computed(() => props.mode !== 'set' && !props.recovered)
const currentLabel = computed(() => t(props.mode === 'unlock' ? 'notes.password' : 'notes.currentPassword'))
const remaining = computed(() => {
    const seconds = Math.max(0, Math.ceil(((readyAt.value ?? 0) - now.value) / 1000))
    return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map((n) => String(n).padStart(2, '0'))
        .join(':')
})
let timer: number | undefined
let disposed = false
function tick() {
    now.value = Date.now()
    clearTimeout(timer)
    if (!disposed && (seconds.value || (readyAt.value ?? 0) > now.value)) timer = window.setTimeout(tick, 1000)
}
async function refresh() {
    if (!needsCurrent.value || unsupported.value) return
    try {
        until.value = await blockedUntil(info.value.id)
        if (device.value) readyAt.value = await deviceStatus(info.value.ticket)
        tick()
    } catch {
        error.value = t('notes.protectionUnavailable')
    }
}
onMounted(() => {
    void refresh()
    window.addEventListener('focus', refresh)
})
onBeforeUnmount(() => {
    disposed = true
    clearTimeout(timer)
    window.removeEventListener('focus', refresh)
})
async function toggle() {
    forgot.value = !forgot.value
    current.value = error.value = ''
    await refresh()
    await nextTick()
    form.value?.querySelector<HTMLElement>('input, button')?.focus()
}
async function schedule(start: boolean) {
    if (!device.value || busy.value) return
    busy.value = true
    try {
        error.value = ''
        readyAt.value = await scheduleDeviceRecovery(info.value.ticket, start)
        tick()
    } catch {
        error.value = t('notes.noDeviceKey')
    } finally {
        busy.value = false
    }
}

function updatePin(value: string) {
    current.value = value
    if (props.mode !== 'unlock' || forgot.value) return
    error.value = ''
    if (value.length === 6) void submit()
}

async function submit() {
    if (disabled.value) return
    error.value = ''
    if (forgot.value && !account.value && !(device.value && readyAt.value && readyAt.value <= now.value)) return
    if (
        (creating.value && password.value.length !== 6) ||
        (needsCurrent.value && !forgot.value && current.value.length !== 6)
    ) {
        error.value = t('notes.passwordLength')
        return
    }
    if (creating.value && password.value !== confirm.value) {
        error.value = t('notes.passwordMismatch')
        return
    }
    busy.value = true
    try {
        const duration = choice.value === '15' || choice.value === '30' ? choice.value : 'once'
        await props.apply(current.value, creating.value ? password.value : null, duration, forgot.value)
        password.value = confirm.value = current.value = ''
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : t('notes.notSaved')
        current.value = ''
        await refresh()
        if (seconds.value) error.value = ''
    } finally {
        busy.value = false
        await nextTick()
        if (error.value) form.value?.querySelector('input')?.focus()
    }
}
</script>

<template>
    <form
        ref="form"
        class="password-form"
        :class="{ unlocking: mode === 'unlock' }"
        autocomplete="off"
        @submit.prevent="submit"
    >
        <header v-if="mode === 'unlock'">
            <ZhijianIcons.ShieldCheckIcon class="zj-icon" aria-hidden="true" />
            <h2>{{ t(forgot ? 'notes.recoveryTitle' : 'notes.encrypted') }}</h2>
            <p v-if="!unsupported && !forgot" role="status">
                {{ t(busy ? 'notes.verifying' : 'notes.autoUnlockHint') }}
            </p>
        </header>
        <InlineNotice v-if="unsupported" tone="warning" role="alert">{{
            t('notes.unsupportedEncryption')
        }}</InlineNotice>
        <template v-else-if="forgot">
            <template v-if="account">
                <p>{{ t('notes.accountHint') }}</p>
                <TextField
                    v-model="current"
                    :label="t('notes.loginPassword')"
                    type="password"
                    autocomplete="off"
                    required
                    :disabled="disabled"
                />
                <Button type="submit" variant="primary" :disabled="disabled">{{ t('notes.recoverAccess') }}</Button>
            </template>
            <template v-else-if="device && readyAt !== undefined">
                <p>{{ t('notes.waitHint') }}</p>
                <Button v-if="!readyAt" variant="primary" :disabled="disabled" @click="schedule(true)">{{
                    t('notes.requestRecovery')
                }}</Button>
                <template v-else>
                    <output v-if="readyAt > now" aria-live="off">{{ remaining }}</output>
                    <Button v-else type="submit" variant="primary" :disabled="disabled">{{
                        t('notes.recoverAccess')
                    }}</Button>
                    <Button :disabled="busy" @click="schedule(false)">{{ t('notes.cancelRecovery') }}</Button>
                </template>
            </template>
            <p v-else>
                {{
                    t(
                        device
                            ? 'notes.noDeviceKey'
                            : info.kind === 'device'
                              ? 'notes.upgradeRecovery'
                              : 'notes.originalAccount',
                    )
                }}
            </p>
        </template>
        <template v-else>
            <p v-if="recovered">{{ t('notes.recoveredHint') }}</p>
            <p v-if="creating">
                {{ t('notes.protectionHint') }}
                {{ t(scope === 'device' ? 'notes.deviceHint' : 'notes.accountProtection') }}
            </p>
            <p v-if="mode === 'remove'">{{ t('notes.removeHint') }}</p>
            <NotePinField
                v-if="needsCurrent"
                :model-value="current"
                :label="currentLabel"
                autofocus
                :disabled="disabled"
                @update:model-value="updatePin"
            />
            <template v-if="creating">
                <NotePinField
                    v-model="password"
                    :label="t(mode === 'set' ? 'notes.password' : 'notes.newPassword')"
                    :autofocus="!needsCurrent"
                    :disabled="disabled"
                />
                <NotePinField v-model="confirm" :label="t('notes.confirmPassword')" :disabled="disabled" />
            </template>
            <div v-if="mode !== 'remove'" class="duration">
                <span>{{ t(creating ? 'notes.defaultDuration' : 'notes.duration') }}</span>
                <SegmentedControl
                    v-model="choice"
                    :label="t(creating ? 'notes.defaultDuration' : 'notes.duration')"
                    :options="durations"
                    :disabled="busy"
                />
                <p>{{ choice === 'once' ? t('notes.onceHint') : t('notes.timedHint', { count: choice }) }}</p>
            </div>
            <div v-if="mode !== 'unlock'" class="buttons">
                <Button size="sm" :disabled="busy" @click="emit('cancel')">{{ t('common.cancel') }}</Button>
                <Button type="submit" size="sm" variant="primary" :disabled="disabled">{{ t(labels[mode]) }}</Button>
            </div>
        </template>
        <InlineNotice v-if="seconds" tone="warning" role="alert">{{
            t('notes.retryIn', { count: seconds })
        }}</InlineNotice>
        <InlineNotice v-else-if="error" tone="warning" role="alert">{{ error }}</InlineNotice>
        <Button v-if="mode === 'unlock' && !unsupported" variant="ghost" size="sm" :disabled="busy" @click="toggle">
            {{ t(forgot ? 'notes.backToPin' : readyAt ? 'notes.viewRecovery' : 'notes.forgot') }}
        </Button>
    </form>
</template>

<style scoped>
.password-form {
    display: grid;
    gap: 14px;
    min-inline-size: 0;
    font-size: var(--zj-text-control);
}
.unlocking {
    inline-size: min(100%, 19rem);
    margin: auto;
    gap: 14px;
}
output {
    text-align: center;
    font-variant-numeric: tabular-nums;
    font-size: var(--zj-text-heading);
}
header {
    display: grid;
    justify-items: center;
    gap: 10px;
}
header .zj-icon {
    width: 32px;
    height: 32px;
    color: var(--zj-button-primary-surface);
}
h2 {
    margin: 0;
    font-size: var(--zj-text-heading);
    font-weight: 400;
}
p {
    margin: 0;
    color: var(--zj-ui-muted);
    line-height: 1.6;
}
.duration {
    display: grid;
    gap: 7px;
}
.duration p {
    font-size: var(--zj-text-caption);
}
.duration :deep(.segment-option) {
    flex: 1;
}
.buttons {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
}
</style>
