<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { t } from '../../localization'
import { Button, Dialog, InlineNotice, StatusBadge, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { errorMessage, type Account } from './account'

const { account, checkNotes } = defineProps<{ account: Account; checkNotes?: () => Promise<boolean> }>()
const saving = ref(false)
const warning = ref(false)
let disposed = false
onScopeDispose(() => {
    disposed = true
})
watch(account.sessionId, () => {
    warning.value = false
})
const { serviceOrigin, user } = account
const draft = ref(serviceOrigin.value)
const testing = ref(false)
const feedback = ref<
    | { tone: 'success'; key: 'service.tested' | 'service.addressSaved' | 'service.addressSavedSignIn' }
    | { tone: 'danger'; text: string }
>()
const changed = computed(() => draft.value.trim() !== serviceOrigin.value)
const connection = computed(() =>
    t(serviceOrigin.value ? 'service.custom' : account.sameOrigin ? 'service.sameOrigin' : 'service.offline'),
)
const activeAddress = computed(
    () => serviceOrigin.value || (account.sameOrigin ? window.location.origin : t('service.noAddress')),
)

watch(
    draft,
    () => {
        feedback.value = undefined
        warning.value = false
    },
    { flush: 'sync' },
)
watch(serviceOrigin, (origin) => {
    draft.value = origin
})

async function testConnection() {
    if (testing.value || (!draft.value.trim() && !account.sameOrigin)) return
    const address = draft.value
    testing.value = true
    feedback.value = undefined
    try {
        await account.testService(address)
        if (draft.value === address) feedback.value = { tone: 'success', key: 'service.tested' }
    } catch (cause) {
        if (draft.value === address) feedback.value = { tone: 'danger', text: errorMessage(cause) }
    } finally {
        testing.value = false
    }
}

async function saveAddress(confirmed = false) {
    if (testing.value || saving.value || !changed.value) return
    const session = account.sessionId.value
    const address = draft.value
    saving.value = true
    feedback.value = undefined
    try {
        if (checkNotes && !confirmed) {
            const pending = await checkNotes()
            if (disposed || session !== account.sessionId.value || address !== draft.value) return
            if (pending) {
                warning.value = true
                return
            }
        }
        warning.value = false
        const signedIn = !!user.value
        account.setService(draft.value)
        draft.value = serviceOrigin.value
        feedback.value = {
            tone: 'success',
            key: signedIn && !user.value ? 'service.addressSavedSignIn' : 'service.addressSaved',
        }
    } catch (cause) {
        feedback.value = { tone: 'danger', text: errorMessage(cause) }
    } finally {
        saving.value = false
    }
}
</script>

<template>
    <div class="service-grid">
        <SurfacePanel as="section" variant="raised" class="service-card" aria-labelledby="service-title">
            <header class="service-heading">
                <span class="service-mark"><ZhijianIcons.ServersIcon aria-hidden="true" /></span>
                <div class="service-heading-copy">
                    <h2 id="service-title">{{ t('service.title') }}</h2>
                    <p>{{ t('service.hint') }}</p>
                </div>
            </header>
            <form class="service-form" @submit.prevent="saveAddress()">
                <TextField
                    v-model="draft"
                    :label="t('service.address')"
                    placeholder="https://aye.example.com"
                    inputmode="url"
                    autocomplete="off"
                    spellcheck="false"
                    maxlength="300"
                    :disabled="testing || saving"
                    :description="
                        t(account.sameOrigin ? 'service.addressHintSameOrigin' : 'service.addressHintOffline')
                    "
                />
                <div class="service-footer">
                    <p v-if="user">{{ t('service.signInAgain') }}</p>
                    <div class="service-actions">
                        <Button
                            variant="outline"
                            :loading="testing"
                            :disabled="saving || (!draft.trim() && !account.sameOrigin)"
                            @click="testConnection"
                        >
                            {{ t(testing ? 'service.testing' : 'service.test') }}
                        </Button>
                        <Button type="submit" variant="primary" :loading="saving" :disabled="testing || !changed">{{
                            t('service.save')
                        }}</Button>
                    </div>
                </div>
                <InlineNotice
                    v-if="feedback"
                    :role="feedback.tone === 'danger' ? 'alert' : 'status'"
                    :tone="feedback.tone"
                >
                    {{ feedback.tone === 'success' ? t(feedback.key) : feedback.text }}
                </InlineNotice>
            </form>
        </SurfacePanel>

        <SurfacePanel as="section" variant="raised" class="service-card" aria-labelledby="connection-title">
            <header class="service-heading connection-heading">
                <div class="service-heading-copy">
                    <h2 id="connection-title">{{ t('service.current') }}</h2>
                    <p>{{ t('service.currentHint') }}</p>
                </div>
                <StatusBadge variant="raised">{{ connection }}</StatusBadge>
            </header>
            <dl class="connection-details">
                <dt>{{ t('service.addressInUse') }}</dt>
                <dd>{{ activeAddress }}</dd>
            </dl>
            <p>
                {{
                    t(
                        checkNotes
                            ? 'service.separateSpaces'
                            : serviceOrigin || account.sameOrigin
                              ? 'service.localUnaffected'
                              : 'service.offlineHint',
                    )
                }}
            </p>
        </SurfacePanel>

        <Dialog
            v-model:open="warning"
            :title="t('service.pendingNotes')"
            :description="t('service.pendingNotesHint')"
            :close-label="t('common.closeDialog')"
        >
            <template #footer>
                <div class="service-actions">
                    <Button variant="ghost" @click="warning = false">{{ t('common.cancel') }}</Button>
                    <Button variant="primary" @click="saveAddress(true)">{{ t('service.switchAnyway') }}</Button>
                </div>
            </template>
        </Dialog>
    </div>
</template>

<style scoped>
.service-grid {
    display: grid;
    gap: 20px;
}
@container general-settings (min-width: 46rem) {
    .service-grid {
        grid-template-columns: minmax(0, 5fr) minmax(0, 3fr);
    }
}
.service-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 12px;
}
.service-mark {
    display: grid;
    flex: none;
    place-items: center;
    inline-size: 38px;
    block-size: 38px;
    border-radius: 10px;
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.service-mark svg {
    inline-size: 23px;
    block-size: 23px;
}
.service-heading-copy {
    flex: 1 1 11rem;
    min-inline-size: 0;
}
.service-heading h2 {
    margin: 0 0 2px;
    font-size: var(--zj-text-subtitle, 16px);
    font-weight: 400;
}
.service-card p {
    margin: 0;
    color: var(--zj-heading-muted, #3b3d3b);
    font-size: var(--zj-text-caption, 12px);
    line-height: 1.5;
}
.connection-heading {
    min-block-size: 38px;
}
.connection-heading .service-heading-copy {
    flex-basis: 7rem;
}
.connection-details {
    display: grid;
    gap: 4px;
    margin: 14px 0 10px;
    padding: 10px 12px;
    border-radius: var(--zj-radius, 10px);
    background: var(--zj-search-inset);
    box-shadow: var(--zj-field-shadow);
}
.connection-details dt {
    color: var(--zj-heading-muted, #3b3d3b);
    font-size: var(--zj-text-caption, 12px);
}
.connection-details dd {
    margin: 0;
    font-size: var(--zj-text-control, 13px);
    overflow-wrap: anywhere;
}
.service-form {
    display: grid;
    gap: 14px;
    padding-block-start: 14px;
    margin-block-start: 14px;
    border-block-start: 1px solid var(--zj-border);
}
.service-footer,
.service-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
}
.service-footer {
    justify-content: space-between;
}
.service-actions {
    margin-inline-start: auto;
    gap: 8px;
}
</style>
