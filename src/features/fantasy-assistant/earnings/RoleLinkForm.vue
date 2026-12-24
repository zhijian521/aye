<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import type { EarningsStore, PointCardChange, PointCardMonth } from '../../../contracts/earnings'
import { t } from '../../../localization'
import { Button, SelectField } from '../../../ui'
import { profileLabel } from '../characters/roster'
import { today } from './earnings-ledger'

const props = defineProps<{ store: EarningsStore; locked: boolean }>()
const emit = defineEmits<{ submit: [change: PointCardChange] }>()
const data = shallowRef<PointCardMonth>()
const failed = ref(false)
const roleId = ref('')
const characterId = ref('')
const profiles = computed(() => data.value?.profiles ?? [])
const links = computed(() => new Map(data.value?.roleLinks?.map((link) => [link.roleId, link.characterId])))
const previous = computed(() => links.value.get(roleId.value))
const active = computed(
    () => previous.value && data.value?.sessions.some((row) => row.roleId === roleId.value && row.seconds === null),
)
const available = computed(() =>
    profiles.value.filter((p) => !data.value?.roleLinks?.some((link) => link.characterId === p.id)),
)
const selected = computed(() => available.value.find((p) => p.id === characterId.value))
const unlinking = computed(() => !!previous.value && characterId.value === '!')
// 只有关联同名档案时才需要额外的身份信息。
function linkLabel(profile: (typeof profiles.value)[number]) {
    return profiles.value.some((p) => p.id !== profile.id && p.name === profile.name)
        ? profileLabel(profile, profiles.value)
        : profile.name
}
const choices = computed(() => [
    ...available.value.map((p) => ({ value: p.id, label: linkLabel(p) })),
    ...(previous.value ? [{ value: '!', label: t('fantasy.link.unlink') }] : []),
])
watch(roleId, () => {
    characterId.value = ''
})
const options = computed(() =>
    (data.value?.roles ?? []).map((role) => {
        const current = profiles.value.find((p) => p.id === links.value.get(role.id))
        const label = current
            ? linkLabel(current)
            : t(links.value.has(role.id) ? 'fantasy.link.missing' : 'fantasy.link.pending')
        const generated =
            current && (role.name === current.name || role.name === [current.name, current.server].join(' · '))
        return { value: role.id, label: generated ? label : `${role.name} · ${label}` }
    }),
)

async function load() {
    failed.value = false
    try {
        const next = await props.store.listPointCards(today().slice(0, 7), true)
        if (!next.profiles) {
            failed.value = true
            return
        }
        data.value = next
        roleId.value = ''
    } catch {
        failed.value = true
    }
}

function submit() {
    const profile = selected.value
    if (props.locked || !roleId.value || active.value) return
    if (unlinking.value && previous.value) {
        emit('submit', { type: 'unlink-role', roleId: roleId.value, previous: previous.value })
        return
    }
    if (!profile) return
    emit('submit', {
        type: 'link-role',
        request: {
            roleId: roleId.value,
            create: false,
            previous: previous.value,
            characterId: profile.id,
            revision: profile.revision,
        },
    })
}

void load()
</script>

<template>
    <div v-if="failed" role="alert" class="earnings-feedback">
        {{ t('fantasy.link.readError') }} <Button size="sm" @click="load">{{ t('common.retry') }}</Button>
    </div>
    <p v-else-if="!data" class="earnings-feedback" role="status">{{ t('fantasy.link.loading') }}</p>
    <p v-else-if="!available.length && !links.size" class="earnings-feedback">{{ t('fantasy.link.empty') }}</p>
    <form v-else class="link-form" @submit.prevent="submit">
        <SelectField
            v-if="data.roles.length"
            v-model="roleId"
            :label="t('fantasy.link.role')"
            :options="options"
            :placeholder="t('fantasy.link.chooseRole')"
            :disabled="locked"
            truncate
        />
        <SelectField
            v-if="choices.length"
            v-model="characterId"
            :label="t('fantasy.link.profile')"
            :placeholder="t('fantasy.link.chooseProfile')"
            truncate
            :options="choices"
            :disabled="locked || !!active || !roleId"
        />
        <p v-if="active" role="status" class="earnings-feedback">{{ t('fantasy.link.stop') }}</p>
        <p v-else-if="unlinking" class="earnings-feedback">{{ t('fantasy.link.keepHistory') }}</p>
        <p v-else-if="!choices.length" class="earnings-feedback">{{ t('fantasy.link.empty') }}</p>
        <p v-else-if="roleId" class="earnings-feedback">
            {{ t('fantasy.link.impact', { count: data.usage?.[roleId] ?? 0 }) }}
        </p>
        <div class="earnings-actions">
            <Button
                type="submit"
                variant="primary"
                :disabled="locked || !roleId || (!selected && !unlinking) || !!active"
            >
                {{
                    t(
                        unlinking
                            ? 'fantasy.link.confirmUnlink'
                            : previous
                              ? 'fantasy.link.reassign'
                              : 'fantasy.link.confirm',
                    )
                }}
            </Button>
        </div>
    </form>
</template>

<style scoped>
.link-form {
    display: grid;
    gap: var(--zj-space-md);
    grid-template-columns: minmax(0, 1fr);
}
.link-form .earnings-actions {
    justify-content: end;
    margin: 0;
}
</style>
