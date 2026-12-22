<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import type { EarningsStore, PointCardChange, PointCardMonth } from '../../../contracts/earnings'
import { t } from '../../../localization'
import { Button, SectionHeader, SelectField, SurfacePanel, Switch } from '../../../ui'
import { landingPage, preference, savePreference } from '../preferences'
import { coinUnits, parseCoinUnits, today } from '../earnings/earnings-ledger'
import { useLedgerWrites } from '../earnings/ledger-writes'
import LedgerCoinField from '../earnings/LedgerCoinField.vue'

const props = defineProps<{ store?: EarningsStore }>()
const data = shallowRef<PointCardMonth>()
const landing = ref(landingPage())
const automatic = ref(preference('automatic'))
const bill = ref(preference('bill'))
const price = ref('')
const writes = useLedgerWrites(props.store)
const busy = writes.cards.busy
const locked = computed(() => !data.value || !!writes.cards.pending.value || busy.value || writes.restoring.value)
const failed = ref(false)
const readError = ref(false)
const destinations = computed(() => (['earnings', 'overview', 'accounts', 'warehouse', 'prices', 'characters', 'goals'] as const)
  .map(value => ({ value, label: t(`nav.${value}`) })))
function save(key: 'landing' | 'automatic' | 'bill', value: string | boolean) {
  failed.value = !savePreference(key, value)
  landing.value = landingPage()
  automatic.value = preference('automatic')
  bill.value = preference('bill')
}
async function load() {
  if (!props.store) return
  try {
    const next = await props.store.listPointCards(today().slice(0, 7))
    if (!next?.unitCoins) throw new Error()
    price.value = coinUnits(next.unitCoins)
    data.value = next
    readError.value = false
  } catch { readError.value = true; data.value = undefined }
}
async function update(change: PointCardChange) {
  if (!props.store || locked.value) return
  busy.value = true
  failed.value = false
  try { await props.store.changePointCards(change) } catch { failed.value = true }
  await load()
  busy.value = false
}
function changePrice() {
  const unitCoins = parseCoinUnits(price.value)
  if (!unitCoins || unitCoins > 1_000_000_000) { failed.value = true; return }
  void update({ type: 'set-price', unitCoins })
}
function sync(event: Event, value: boolean) {
  if (event.target instanceof HTMLInputElement) event.target.checked = value
}
void load()
</script>
<template>
  <SurfacePanel as="section" class="business fantasy-panel" :aria-label="t('fantasy.biz.settings')">
    <SectionHeader :title="t('fantasy.biz.settings')" />
    <div class="fields">
      <SelectField :model-value="landing" :options="destinations" :label="t('fantasy.biz.landing')" @update:model-value="save('landing', $event)"
        @change="($event.target as HTMLSelectElement).value = landing" />
      <template v-if="store">
        <form @submit.prevent="changePrice">
          <LedgerCoinField v-model="price" :disabled="locked" :label="t('fantasy.ledger.rateField')" />
          <Button :disabled="locked" type="submit">{{ t('common.save') }}</Button>
        </form>
        <Switch :label="t('fantasy.ledger.auto')" :model-value="!!data?.automatic" :disabled="locked"
          @change="sync($event, !!data?.automatic)" @update:model-value="update({ type: 'automatic', enabled: $event })" />
        <Switch :label="t('fantasy.ledger.bill')" :model-value="!!data && !data.billingPaused" :disabled="locked"
          @change="sync($event, !!data && !data.billingPaused)" @update:model-value="update({ type: 'billing', enabled: $event, occurredOn: today() })" />
        <Switch :label="t('fantasy.biz.link')" :model-value="automatic" @change="sync($event, automatic)" @update:model-value="save('automatic', $event)" />
        <Switch :label="t('fantasy.biz.charge')" :model-value="bill" :disabled="!automatic" @change="sync($event, bill)" @update:model-value="save('bill', $event)" />
      </template>
    </div>
    <small v-if="store">{{ t('fantasy.biz.linkHint') }}</small>
    <p v-if="readError" role="alert">{{ t('fantasy.ledger.retry') }} <Button @click="load">{{ t('common.retry') }}</Button></p>
    <p v-if="failed" role="alert">{{ t('fantasy.biz.failed') }}</p>
  </SurfacePanel>
</template>
<style scoped>
.business { display: grid; gap: 14px; }
.fields { display: grid; align-items: end; gap: 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.fields > :deep(.zj-field) { max-width: 16rem; }
@media (max-width: 740px) { .fields { grid-template-columns: minmax(0, 1fr); } }
form { display: flex; align-items: end; gap: 8px; }
small { color: var(--zj-muted); }
</style>
