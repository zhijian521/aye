<script setup lang="ts">
import { t } from '../../localization'
import { computed, ref, useId, watch } from 'vue'
import {
    Button,
    Dialog,
    FileField,
    InlineNotice,
    PageHeading,
    StatusBadge,
    SurfacePanel,
    TextField,
    ZhijianIcons,
} from '../../ui'
import { errorMessage, type Account } from './account'
import { prepareAvatar } from './avatar'

const { account, defaultAvatar } = defineProps<{ account: Account; defaultAvatar: string }>()
const emit = defineEmits<{ login: [] }>()
const { user, sessionNotice } = account
const formId = useId()
const editing = ref(false)
const name = ref('')
const file = ref<File | null>(null)
const avatar = ref<Awaited<ReturnType<typeof prepareAvatar>> | null>()
const converting = ref(false)
const saving = ref(false)
const signingOut = ref(false)
const saved = ref(false)
const fileError = ref('')
const saveError = ref('')
const currentAvatar = computed(() => user.value?.avatar ?? defaultAvatar)
const previewAvatar = computed(() =>
    avatar.value === null ? defaultAvatar : (avatar.value?.preview ?? currentAvatar.value),
)
const canSave = computed(
    () =>
        !!user.value &&
        !!name.value.trim() &&
        !converting.value &&
        (!file.value || !!avatar.value) &&
        (name.value.trim() !== user.value.nickname || avatar.value !== undefined),
)

watch(user, (identity) => {
    if (!identity) {
        editing.value = false
        saved.value = false
    }
})
watch(editing, (open) => {
    if (open) return
    file.value = null
    avatar.value = undefined
    saveError.value = ''
})
watch(
    file,
    async (value, _, invalidate) => {
        let active = true
        invalidate(() => {
            active = false
        })
        avatar.value = undefined
        fileError.value = saveError.value = ''
        converting.value = !!value
        if (!value) return
        try {
            const prepared = await prepareAvatar(value)
            if (active) avatar.value = prepared
        } catch (cause) {
            if (active) fileError.value = errorMessage(cause)
        } finally {
            if (active) converting.value = false
        }
    },
    { flush: 'sync' },
)

function edit() {
    if (!user.value) return
    name.value = user.value.nickname
    saved.value = false
    editing.value = true
}

function resetAvatar() {
    file.value = null
    avatar.value = user.value?.avatar ? null : undefined
    fileError.value = saveError.value = ''
}

async function save() {
    if (!editing.value || !canSave.value || saving.value) return
    saving.value = true
    saveError.value = ''
    try {
        await account.saveProfile(name.value.trim(), avatar.value === null ? null : avatar.value?.pixels)
        saved.value = true
        editing.value = false
    } catch (cause) {
        saveError.value = errorMessage(cause)
    } finally {
        saving.value = false
    }
}

async function logout() {
    if (signingOut.value) return
    signingOut.value = true
    try {
        await account.logout()
    } finally {
        signingOut.value = false
    }
}
</script>

<template>
    <div class="account-settings">
        <PageHeading :title="t('account.heading')" :description="t('account.description')" />
        <SurfacePanel as="section" variant="raised" class="identity-card" aria-labelledby="account-card-title">
            <header class="identity-heading">
                <h2 id="account-card-title">{{ t('account.loginInfo') }}</h2>
                <StatusBadge variant="raised" :tone="user ? 'success' : 'neutral'">{{
                    user ? t('account.signedIn') : t('account.signedOut')
                }}</StatusBadge>
            </header>
            <div class="identity-main">
                <img class="identity-avatar" :src="currentAvatar" alt="" />
                <div class="identity-copy">
                    <p class="identity-name">{{ user?.nickname ?? t('account.localWorkspace') }}</p>
                    <p class="identity-meta">
                        {{
                            user
                                ? `@${user.username} · ${t(user.role === 'admin' ? 'account.admin' : 'account.member')}`
                                : t('account.localAccess')
                        }}
                    </p>
                </div>
                <Button v-if="user" class="identity-action" variant="primary" :disabled="signingOut" @click="edit">{{
                    t('account.editProfile')
                }}</Button>
                <Button v-else class="identity-action" variant="primary" @click="emit('login')">{{
                    t('account.accountLogin')
                }}</Button>
            </div>
            <footer v-if="user" class="identity-footer">
                <p class="identity-meta">{{ t('account.profileNote') }}</p>
                <div class="identity-actions">
                    <Button size="sm" variant="ghost" :loading="signingOut" @click="logout">{{
                        t('account.signOut')
                    }}</Button>
                </div>
            </footer>
            <InlineNotice v-if="saved || sessionNotice" role="status" :tone="saved ? 'success' : 'neutral'">
                {{ saved ? t('account.profileSaved') : sessionNotice }}
            </InlineNotice>
        </SurfacePanel>

        <slot name="data" />
        <slot v-if="user" name="sync" />

        <Dialog
            :close-label="t('common.closeDialog')"
            v-model:open="editing"
            class="profile-dialog"
            :title="t('account.editProfile')"
            size="sm"
            :description="t('account.profileDescription')"
            :dismissible="!saving"
        >
            <template #icon><ZhijianIcons.CharactersIcon class="editor-mark" /></template>
            <form :id="formId" class="profile-form" @submit.prevent="save">
                <div class="avatar-editor">
                    <img class="editor-avatar" :src="previewAvatar" :alt="t('account.avatarPreview')" />
                    <div class="avatar-preview-copy">
                        <p>{{ t('account.avatarPreview') }}</p>
                        <p class="identity-meta" role="status">
                            {{
                                converting
                                    ? t('account.processingAvatar')
                                    : avatar === null
                                      ? t('account.usesDefaultAvatar')
                                      : avatar
                                        ? t('account.usesNewAvatar')
                                        : t('account.avatarCrop')
                            }}
                        </p>
                    </div>
                </div>
                <FileField
                    v-model="file"
                    :label="t('account.changeAvatar')"
                    :choose-label="t('common.chooseFile')"
                    :empty-label="t('common.noFile')"
                    :clear-label="t('common.clear')"
                    :clear-aria-label="t('common.clearField', { label: t('account.changeAvatar') })"
                    accept="image/jpeg,image/png,image/webp"
                    :disabled="saving"
                    :description="t('account.avatarFormats')"
                    :error="fileError || undefined"
                />
                <Button
                    v-if="user?.avatar || file"
                    class="reset-avatar"
                    size="sm"
                    variant="ghost"
                    :disabled="saving || avatar === null"
                    @click="resetAvatar"
                >
                    {{ t('account.resetAvatar') }}
                </Button>
                <TextField
                    v-model="name"
                    :label="t('account.displayName')"
                    :description="t('account.profileNameNote')"
                    required
                    maxlength="80"
                    autofocus
                    :disabled="saving"
                    @input="saveError = ''"
                />
                <InlineNotice v-if="saveError" role="alert" tone="danger">{{ saveError }}</InlineNotice>
            </form>
            <template #footer>
                <div class="identity-actions">
                    <Button variant="ghost" :disabled="saving" @click="editing = false">{{
                        t('common.cancel')
                    }}</Button>
                    <Button :form="formId" type="submit" variant="primary" :loading="saving" :disabled="!canSave">{{
                        t('account.saveProfile')
                    }}</Button>
                </div>
            </template>
        </Dialog>
    </div>
</template>

<style scoped>
.account-settings {
    display: grid;
    gap: var(--zj-page-gap);
    min-inline-size: 0;
    max-inline-size: 68rem;
    margin-inline: auto;
}
.identity-card {
    display: grid;
    gap: 14px;
}
.identity-heading,
.identity-main,
.identity-footer,
.identity-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
}
.identity-heading,
.identity-footer {
    justify-content: space-between;
}
.identity-heading h2 {
    margin: 0;
    font-size: var(--zj-text-subtitle, 16px);
    font-weight: 400;
}
.identity-main,
.avatar-editor {
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.identity-main {
    padding: clamp(10px, 2.5vw, 16px);
    border-radius: var(--zj-radius, 10px);
}
.identity-avatar,
.editor-avatar {
    display: block;
    flex: none;
    object-fit: cover;
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--zj-surface);
    box-shadow: var(--zj-compact-shadow);
}
.identity-avatar {
    inline-size: 50px;
}
.identity-copy {
    flex: 1 1 9rem;
    min-inline-size: 0;
    overflow-wrap: anywhere;
}
.identity-name {
    margin: 0 0 3px;
    font-size: var(--zj-text-title, 17px);
    line-height: 1.3;
}
.identity-meta {
    margin: 0;
    color: var(--zj-heading-muted, #3b3d3b);
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.5;
}
.identity-action,
.identity-actions {
    margin-inline-start: auto;
}
.identity-actions {
    justify-content: flex-end;
    gap: 6px;
}
.editor-mark {
    flex: none;
    inline-size: 26px;
    block-size: 26px;
}
.profile-form {
    display: grid;
    gap: 12px;
}
.avatar-editor {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px;
    border-radius: var(--zj-radius, 10px);
}
.editor-avatar {
    inline-size: 56px;
}
.avatar-preview-copy p:first-child {
    margin: 0 0 3px;
    font-size: var(--zj-text-body, 14px);
}
.reset-avatar {
    justify-self: start;
    margin-block-start: -6px;
}
</style>
