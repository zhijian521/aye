<script setup lang="ts">
import { activeLocale, t } from '../../../localization'
import { computed } from 'vue'
import { IconButton, TextField } from '../../../ui'
import { MinusIcon, PlusIcon } from '../../../ui/icons'
import { coinUnits, parseCoinUnits } from './earnings-ledger'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ label: string; presentation?: 'large'; disabled?: boolean; maxCoins?: number }>()
const model = defineModel<string>({ required: true })
const step = 10_000
const coins = computed(() => (/^0*(?:\.0{0,4})?$/.test(model.value.trim()) ? 0 : parseCoinUnits(model.value)))
function adjust(delta: number) {
    if (props.disabled || coins.value === undefined) return
    model.value = coinUnits(Math.max(0, coins.value + delta))
}
</script>

<template>
    <div class="ledger-coin-field" :lang="activeLocale" :class="{ 'is-large': presentation === 'large' }">
        <IconButton
            v-if="presentation"
            :icon="MinusIcon"
            variant="secondary"
            :label="t('fantasy.ledger.decrease')"
            :disabled="disabled || !coins"
            @click="adjust(-step)"
        />
        <div class="coin-input">
            <TextField
                v-bind="$attrs"
                v-model="model"
                :label="label"
                :presentation="presentation"
                :disabled="disabled"
                :aria-description="t('fantasy.ledger.unitHint')"
                autocomplete="off"
                inputmode="decimal"
            />
            <span aria-hidden="true">{{ t('fantasy.ledger.tenThousand') }}</span>
        </div>
        <IconButton
            v-if="presentation"
            :icon="PlusIcon"
            variant="secondary"
            :label="t('fantasy.ledger.increase')"
            :disabled="disabled || coins === undefined || coins + step > (maxCoins ?? Number.MAX_SAFE_INTEGER)"
            @click="adjust(step)"
        />
    </div>
</template>

<style scoped>
.ledger-coin-field {
    --coin-pad: 2.2rem;
    --coin-height: 35px;
    position: relative;
    min-inline-size: 0;
    align-self: end;
}
.ledger-coin-field:lang(en) {
    --coin-pad: 3.1rem;
}
.ledger-coin-field.is-large {
    --coin-height: max(48px, 3rem);
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: end;
    gap: 10px;
    inline-size: min(100%, 20rem);
    margin-inline: auto;
}
.ledger-coin-field.is-large :deep(.zj-field--large) {
    inline-size: 100%;
}
.ledger-coin-field :deep(.zj-field-control) {
    padding-inline-end: var(--coin-pad);
}
.ledger-coin-field.is-large :deep(.zj-field-control) {
    padding-inline-start: var(--coin-pad);
}
.coin-input {
    position: relative;
    min-inline-size: 0;
}
.is-large .icon-button {
    margin-block-end: calc((var(--coin-height) - var(--zj-control-height, 34px)) / 2);
}
.coin-input > span {
    position: absolute;
    inset-inline-end: 0;
    inset-block-end: 0;
    display: grid;
    place-items: center;
    block-size: var(--coin-height);
    inline-size: var(--coin-pad);
    font-size: var(--zj-text-control);
    color: var(--zj-ui-muted);
    pointer-events: none;
}
</style>
