<script setup lang="ts">
import { t } from '../../localization'
import { computed, ref, watch } from 'vue'
import { Button, Dialog, InlineNotice, SegmentedControl, TextField, ZhijianIcons } from '../../ui'
import { type Account, errorMessage } from './account'

const props = defineProps<{ account: Account; available: boolean }>()
const account = props.account
const { sessionNotice, serviceOrigin } = account
const open = defineModel<boolean>('open', { required: true })
const mode = ref('login')
const name = ref('')
const password = ref('')
const invite = ref('')
const busy = ref(false)
const error = ref('')
const info = ref('')
const modes = computed(() => [
    { value: 'login', label: t('account.login') },
    { value: 'register', label: t('account.register') },
])

watch(open, (visible) => {
    if (visible) return
    password.value = invite.value = error.value = info.value = ''
    mode.value = 'login'
})
watch(mode, () => {
    password.value = invite.value = error.value = ''
})
watch(account.user, (user) => {
    if (user) open.value = false
})
watch(serviceOrigin, () => {
    name.value = password.value = invite.value = error.value = info.value = ''
    mode.value = 'login'
})

async function submit() {
    if (busy.value) return
    busy.value = true
    error.value = info.value = ''
    account.clearSessionNotice()
    try {
        if (mode.value === 'register') {
            await account.register(name.value, password.value, invite.value)
            mode.value = 'login'
            info.value = t('account.registered')
        } else {
            await account.login(name.value, password.value)
            open.value = false
        }
    } catch (cause) {
        error.value = errorMessage(cause)
    } finally {
        busy.value = false
    }
}
</script>

<template>
    <Dialog
        v-if="open"
        :close-label="t('common.closeDialog')"
        class="account-dialog"
        v-model:open="open"
        size="sm"
        title="Aye App"
        :dismissible="!busy"
    >
        <template #icon><ZhijianIcons.CharactersIcon class="identity-mark" aria-hidden="true" /></template>
        <InlineNotice v-if="!available">{{ t('account.noServer') }}</InlineNotice>
        <form v-else class="account-form" @submit.prevent="submit">
            <p v-if="serviceOrigin" class="account-target">
                {{ t('account.currentServer', { origin: serviceOrigin }) }}
            </p>
            <SegmentedControl
                class="account-modes"
                v-model="mode"
                :label="t('account.action')"
                :options="modes"
                :disabled="busy"
            />
            <InlineNotice v-if="info || sessionNotice" role="status">{{ info || sessionNotice }}</InlineNotice>
            <TextField
                v-model="name"
                :label="t('account.username')"
                autocomplete="username"
                required
                minlength="3"
                maxlength="48"
                :placeholder="t('account.usernamePlaceholder')"
                :description="mode === 'register' ? t('account.usernameFormat') : undefined"
                :disabled="busy"
            />
            <TextField
                v-model="password"
                type="password"
                :label="t('account.password')"
                :placeholder="t('account.passwordPlaceholder')"
                :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
                required
                minlength="12"
                maxlength="128"
                :description="mode === 'register' ? t('account.passwordFormat') : undefined"
                :disabled="busy"
            />
            <TextField
                v-if="mode === 'register'"
                v-model="invite"
                :label="t('account.inviteCode')"
                :placeholder="t('account.invitePlaceholder')"
                autocomplete="off"
                required
                minlength="43"
                maxlength="43"
                :disabled="busy"
            />
            <InlineNotice v-if="error" role="alert" tone="danger">{{ error }}</InlineNotice>
            <Button class="account-submit" type="submit" variant="primary" :loading="busy">{{
                mode === 'login' ? t('account.signIn') : t('account.create')
            }}</Button>
        </form>
    </Dialog>
</template>

<style scoped>
.account-dialog :deep(.zj-dialog-header) {
    padding: 18px 18px 14px;
}
.account-dialog :deep(.zj-dialog-body) {
    padding: 16px 18px 18px;
}
.identity-mark {
    flex: none;
    inline-size: 26px;
    block-size: 26px;
}
.account-form {
    display: grid;
    gap: 14px;
}
.account-target {
    margin: 0;
    overflow-wrap: anywhere;
    color: var(--zj-muted);
    font-size: var(--zj-text-caption, 12px);
}
.account-modes :deep(.segment-option) {
    flex: 1 1 0;
}
.account-submit {
    margin-block-start: 4px;
}
</style>
