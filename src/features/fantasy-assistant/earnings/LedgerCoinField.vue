<script setup lang="ts">
import { activeLocale, t } from '../../../localization'
import { TextField } from '../../../ui'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; presentation?: 'large' }>()
const model = defineModel<string>({ required: true })
</script>

<template>
  <div class="ledger-coin-field" :lang="activeLocale" :class="{ 'is-large': presentation === 'large' }">
    <TextField v-bind="$attrs" v-model="model" :label="label" :presentation="presentation"
      :aria-description="t('fantasy.ledger.unitHint')" autocomplete="off" inputmode="decimal" />
    <span aria-hidden="true">{{ t('fantasy.ledger.tenThousand') }}</span>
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
.ledger-coin-field:lang(en) { --coin-pad: 3.1rem; }
.ledger-coin-field.is-large {
  --coin-height: max(48px, 3rem);
  inline-size: min(100%, 13rem);
  margin-inline: auto;
}
.ledger-coin-field.is-large :deep(.zj-field--large) { inline-size: 100%; }
.ledger-coin-field :deep(.zj-field-control) { padding-inline-end: var(--coin-pad); }
.ledger-coin-field.is-large :deep(.zj-field-control) { padding-inline-start: var(--coin-pad); }
.ledger-coin-field > span {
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
