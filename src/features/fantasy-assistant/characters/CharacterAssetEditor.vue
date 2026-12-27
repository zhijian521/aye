<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

import { t } from '../../../localization'
import { Button, Disclosure, SelectField, TextareaField, TextField } from '../../../ui'
import { ArrowRightIcon, CloseIcon, PlusIcon } from '../../../ui/icons'
import { petSkillIcons } from '../game-asset-catalog'
import { skillNames, type AssetGroup, type EditableAsset } from './assets'
import { useAssetFields } from './asset-fields'
import { gearSections, type GearSection } from './gear-fields'
import CharacterGearFields from './CharacterGearFields.vue'
import CharacterAssetStats from './CharacterAssetStats.vue'
import CharacterIcon from './CharacterIcon.vue'
import CharacterPetPicker from './CharacterPetPicker.vue'
import {
    equipmentIcon,
    gearOptions,
    gearSlots,
    assetIcon,
    petSkillIcon,
    portraitName,
    portraitOptions,
} from './game-icons'

const props = defineProps<{
    row: EditableAsset
    group: AssetGroup
    n: number
    disabled: boolean
    occupied: string[]
    standalone?: boolean
}>()
const emit = defineEmits<{ remove: [] }>()
const pet = computed(() => props.group === 'pets')
const details = useAssetFields(() => props.row)
const label = computed(() => t(pet.value ? 'fantasy.roster.pets' : 'fantasy.roster.equipment'))
const slot = computed(() => gearSlots.find((s) => s.id === props.row.slot))
const sections = computed(() => (slot.value && !pet.value ? gearSections(slot.value, details.fields.value) : []))
const actions = computed(() =>
    sections.value.filter(
        (section) =>
            !section.fixed &&
            !['upgrade', 'refine', 'socket', 'ambush'].includes(section.key) &&
            section.options.length > 0,
    ),
)
const icon = computed(() =>
    pet.value
        ? assetIcon('pets', { name: props.row.name, portrait: props.row.portrait, details: '' })
        : slot.value && equipmentIcon(slot.value, props.row),
)
const parts = computed(() =>
    gearSlots
        .filter((s) => s.id === props.row.slot || !props.occupied.includes(s.id))
        .map((s) => ({ value: s.id, label: s.name })),
)
const portraits = computed(() => {
    const current = props.row.portrait
    const extra =
        current && !portraitOptions.some((option) => option.value === current)
            ? [{ value: current, label: portraitName(current) ?? t('fantasy.assets.unknown') }]
            : []
    return [{ value: '', label: t('fantasy.assets.noPortrait') }, ...extra, ...portraitOptions]
})
const skills = computed(() => skillNames(props.row.skillsInput))
const fields = ref<HTMLFieldSetElement>()
const open = ref(false)
const query = ref('')
const more = ref(false)
const picker = ref<{ replace?: string }>()
const kind = computed(() => slot.value?.groups[0]?.kind || slot.value?.name || '')
watch(
    () => props.row,
    () => {
        query.value = ''
        open.value = false
        more.value = false
        picker.value = undefined
    },
)
const options = computed(() => {
    const items = pet.value
        ? petSkillIcons.map((s) => ({ name: s.displayName, image: s.image, level: undefined }))
        : gearOptions(props.row.slot)
    return items.filter((s) => s.name.includes(query.value.trim()))
})

async function addProperty(section: GearSection) {
    const grouped = !section.effect && section.key !== 'status'
    details.append(section.options[0], grouped ? section.key : undefined)
    await nextTick()
    const target = fields.value?.querySelector<HTMLElement>(
        `[data-section="${section.key}"] .property:last-child .property-value`,
    )
    target?.focus()
}

async function showPicker() {
    if (pet.value) {
        picker.value = {}
        return
    }
    open.value = true
    await nextTick()
    fields.value?.querySelector<HTMLInputElement>('.catalog-picker input')?.focus()
}

function choosePetImage(value: string) {
    const replace = picker.value?.replace
    if (replace) props.row.skillsInput = skills.value.map((skill) => (skill === replace ? value : skill)).join('、')
    else props.row.portrait = value
    picker.value = undefined
}

function choose(name: string, level?: number) {
    const row = props.row
    if (pet.value) {
        const current = skills.value
        row.skillsInput = (current.includes(name) ? current.filter((s) => s !== name) : [...current, name]).join('、')
    } else {
        row.name = name
        row.level = level ?? null
        open.value = false
        void nextTick(() =>
            fields.value?.querySelector<HTMLElement>('.catalog-picker summary')?.focus({ preventScroll: true }),
        )
    }
}
</script>

<template>
    <fieldset ref="fields" :disabled="disabled" class="asset-row">
        <div class="asset-scroll">
            <header class="identity">
                <button
                    type="button"
                    class="icon"
                    :class="{ portrait: pet }"
                    :aria-haspopup="pet ? 'dialog' : undefined"
                    :disabled="!pet && !gearOptions(row.slot).length"
                    :aria-label="t(pet ? 'fantasy.assets.choosePortrait' : 'fantasy.assets.pickGear')"
                    @click="showPicker"
                >
                    <CharacterIcon
                        :src="icon"
                        :fallback="Array.from(row.name || slot?.name || label)[0]"
                        width="60"
                        height="60"
                    />
                </button>
                <div class="identity-fields">
                    <div class="name-row">
                        <input
                            v-model="row.name"
                            :autofocus="standalone"
                            class="zj-field-control asset-name"
                            maxlength="60"
                            required
                            :placeholder="t('fantasy.assets.unknownName', { label })"
                            :aria-label="t('fantasy.assets.name', { label, n })"
                        />
                        <Button
                            v-if="!standalone"
                            size="sm"
                            :aria-label="t('fantasy.assets.remove', { label, n })"
                            @click="emit('remove')"
                        >
                            <template #icon><ArrowRightIcon class="zj-icon back" /></template
                            >{{ t(pet ? 'common.remove' : 'fantasy.assets.unequip') }}
                        </Button>
                    </div>
                    <div class="pair">
                        <label v-if="!pet"
                            >{{ t('fantasy.assets.kind') }}
                            <input
                                class="zj-field-control"
                                :value="details.value('类别')"
                                :placeholder="kind"
                                @input="details.set('类别', ($event.target as HTMLInputElement).value)"
                            />
                        </label>
                        <label
                            >{{ t('fantasy.roster.shortLevel') }}
                            <input
                                v-model.number="row.level"
                                class="zj-field-control"
                                :aria-label="t('fantasy.assets.level', { label, n })"
                                type="number"
                                step="1"
                                min="0"
                                max="200"
                            />
                        </label>
                        <label v-if="pet"
                            >{{ t('fantasy.assets.joinLevel') }}
                            <input
                                class="zj-field-control"
                                inputmode="numeric"
                                :value="details.value('参战等级')"
                                @input="details.set('参战等级', ($event.target as HTMLInputElement).value)"
                            />
                        </label>
                    </div>
                </div>
            </header>
            <template v-if="pet">
                <CharacterPetPicker
                    v-if="picker"
                    :portrait="row.portrait"
                    :skills="skills"
                    :replace="picker.replace"
                    @choose="choosePetImage"
                    @close="picker = undefined"
                />
                <CharacterAssetStats :details="details" />
                <div class="selected-skills">
                    <span>{{ t('fantasy.assets.skillTitle') }}</span>
                    <span v-for="(name, i) in skills" :key="i" class="skill">
                        <button
                            type="button"
                            :aria-label="t('fantasy.assets.replaceSkill', { name })"
                            aria-haspopup="dialog"
                            @click="picker = { replace: name }"
                        >
                            <CharacterIcon :src="petSkillIcon(name)" :fallback="name" width="32" height="32" />
                        </button>
                        <button
                            type="button"
                            class="remove-skill"
                            :aria-label="t('fantasy.assets.unlearn', { name })"
                            @click="choose(name)"
                        >
                            <CloseIcon class="zj-icon" />
                        </button>
                    </span>
                    <button type="button" :aria-label="t('fantasy.assets.pickSkill')" @click="open = !open">
                        <PlusIcon class="zj-icon" />
                    </button>
                </div>
            </template>
            <template v-else>
                <CharacterGearFields :sections="sections" :details="details" />
                <TextareaField
                    :model-value="details.value('备注')"
                    :label="t('fantasy.assets.note')"
                    :rows="2"
                    @update:model-value="details.set('备注', $event)"
                />
            </template>
            <Disclosure
                v-if="pet || gearOptions(row.slot).length"
                v-model:open="open"
                class="catalog-picker"
                :summary="t(pet ? 'fantasy.assets.pickSkill' : 'fantasy.assets.pickGear')"
            >
                <template v-if="open">
                    <TextField v-model="query" @keydown.enter.prevent :label="t('fantasy.assets.search')" />
                    <div class="catalog">
                        <button
                            v-for="(entry, i) in options"
                            :key="i"
                            type="button"
                            :aria-pressed="pet ? skills.includes(entry.name) : undefined"
                            :disabled="pet && skills.length >= 40 && !skills.includes(entry.name)"
                            @click="choose(entry.name, entry.level)"
                        >
                            <CharacterIcon :src="entry.image" fallback="" width="28" height="28" />{{ entry.name }}
                            <small v-if="entry.level != null">{{
                                t('fantasy.roster.levelValue', { level: entry.level })
                            }}</small>
                        </button>
                        <span v-if="!options.length">{{ t('fantasy.assets.noMatch') }}</span>
                    </div>
                </template>
            </Disclosure>
            <Disclosure v-model:open="more" class="more" :summary="t('fantasy.assets.more')">
                <SelectField
                    v-if="pet"
                    v-model="row.portrait"
                    :label="t('fantasy.assets.portrait', { n })"
                    :options="portraits"
                    truncate
                />
                <SelectField
                    v-else-if="slot && !standalone"
                    v-model="row.slot"
                    :disabled="!!row.warehouse"
                    :label="t('fantasy.assets.part', { n })"
                    :options="parts"
                    @update:model-value="query = ''"
                />
                <TextField
                    v-if="pet"
                    v-model="row.skillsInput"
                    :label="t('fantasy.assets.skills', { n })"
                    :placeholder="t('fantasy.assets.separator')"
                    maxlength="2500"
                />
                <TextareaField
                    :placeholder="t(pet ? 'fantasy.assets.petHint' : 'fantasy.assets.gearHint')"
                    v-model="row.details"
                    :label="t('fantasy.assets.details', { label, n })"
                    :rows="4"
                    maxlength="1000"
                />
            </Disclosure>
        </div>
        <div v-if="actions.length" class="add-rows">
            <Button
                v-for="section in actions"
                :key="section.key"
                size="sm"
                :aria-label="t('fantasy.assets.append', { label: section.title })"
                @click="addProperty(section)"
            >
                <template #icon><PlusIcon class="zj-icon" /></template
                >{{ t('fantasy.assets.row', { label: section.title }) }}
            </Button>
        </div>
    </fieldset>
</template>

<style scoped>
.asset-row {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    height: 100%;
    padding: 0;
    margin: 0;
    border: none;
    font-size: var(--zj-text-caption, 12px);
}
.asset-scroll {
    display: grid;
    align-content: start;
    grid-template-columns: minmax(0, 1fr);
    gap: 13px;
    padding: 14px 15px;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
}
.identity {
    display: grid;
    align-items: center;
    grid-template-columns: 64px minmax(0, 1fr);
    gap: 12px;
    border-bottom: 1px solid var(--zj-border);
    padding-bottom: 14px;
}
.identity-fields {
    display: grid;
    gap: 6px;
}
.name-row {
    display: flex;
    align-items: center;
    gap: 8px;
}
.name-row button {
    flex: none;
    border-radius: 99px;
}
.back {
    rotate: 180deg;
}
.icon {
    display: grid;
    place-items: center;
    padding: 0;
    width: 64px;
    height: 64px;
    border: none;
    border-radius: 30%;
    background: transparent;
    color: inherit;
    font-size: 23px;
}
.icon.portrait,
.icon:hover {
    background: var(--zj-panel-quiet-background);
    box-shadow: var(--zj-rule);
}
.icon :deep(img) {
    object-fit: contain;
    border-radius: inherit;
}
.pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}
.pair label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 5px;
    padding-inline: 6px;
    white-space: nowrap;
}
.asset-row :deep(input.zj-field-control) {
    min-width: 0;
    min-height: 31px;
    padding: 4px;
    text-align: center;
    font-size: var(--zj-text-caption, 12px);
    color: var(--zj-focus);
    font-variant-numeric: tabular-nums;
}
.asset-row .name-row input.asset-name {
    text-align: start;
    padding-inline: 8px;
    color: inherit;
}
.pair input {
    width: min(60%, 58px);
}
.pair input::-webkit-inner-spin-button {
    appearance: none;
}
.add-rows {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    border-top: 1px solid var(--zj-border);
    padding: 12px 15px;
}
.add-rows button {
    border-radius: 99px;
    padding-inline: 9px;
    gap: 5px;
}
.add-rows .zj-icon {
    width: 13px;
    height: 13px;
}
.selected-skills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
}
.selected-skills button {
    justify-content: center;
    min-width: 36px;
    min-height: 36px;
}
.skill {
    position: relative;
    margin: 4px;
}
.selected-skills .remove-skill {
    position: absolute;
    inset: -7px -7px auto auto;
    min-width: 18px;
    min-height: 18px;
    padding: 2px;
    border-radius: 50%;
    background: var(--zj-button-secondary-surface);
    box-shadow: var(--zj-button-secondary-shadow);
}
.remove-skill .zj-icon {
    width: 12px;
    height: 12px;
}
.more :deep(.disclosure-body) {
    display: grid;
    gap: 10px;
}
.catalog {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 140px), 1fr));
    gap: 5px;
    max-height: 188px;
    overflow: auto;
    margin-top: 6px;
    padding: 3px;
}
.catalog button,
.selected-skills button {
    display: flex;
    align-items: center;
    gap: 6px;
    font: inherit;
    color: inherit;
    text-align: start;
    background: var(--zj-panel-quiet-background);
    border: none;
    padding: 3px;
    border-radius: var(--zj-radius);
}
.catalog button:hover,
.selected-skills button:hover,
button[aria-pressed='true'] {
    background: var(--zj-menu-hover);
}
button:focus-visible {
    outline: 2px solid var(--zj-focus);
}
small {
    margin-inline-start: auto;
    color: var(--zj-muted);
}
@container draft (max-width: 325px) {
    .asset-scroll,
    .add-rows {
        padding: 10px;
        gap: 8px;
    }
    .identity {
        grid-template-columns: 48px minmax(0, 1fr);
        gap: 6px;
    }
    .icon,
    .icon :deep(img) {
        width: 48px;
        height: 48px;
    }
    .pair {
        gap: 4px;
    }
    .pair label {
        padding-inline: 0;
    }
}
</style>
