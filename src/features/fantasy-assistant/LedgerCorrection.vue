<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { EarningsEntry, EarningsStore, PointCardRole } from '../../contracts/earnings'
import { Button, Checkbox, Dialog, SelectField, TextField } from '../../ui'
import { allocateQuickCoins, createEarningsEntry, ledgerErrorMessage, MAX_EARNINGS_NOTE_LENGTH, MAX_SPLIT_ROLES, numberFormat, positiveInteger, validName } from './earnings-ledger'
import { useLedgerWrites } from './ledger-writes'

const props = defineProps<{ store: EarningsStore; entry?: EarningsEntry; roles: readonly PointCardRole[] }>()
const emit = defineEmits<{ corrected: []; reload: [] }>()
const open = defineModel<boolean>('open', { required: true })
const { correction: { busy, pending, error }, restoring } = useLedgerWrites(props.store)
const date = ref('')
const note = ref('')
const direction = ref('income')
const name = ref('')
const amount = ref('')
const price = ref('')
const quantity = ref('')
const roleIds = ref<string[]>([])
const locked = computed(() => restoring.value || busy.value || Boolean(pending.value))
const quick = computed(() => pending.value?.quick ?? props.entry?.quick)
const total = computed(() => (positiveInteger(price.value) ?? 0) * (positiveInteger(quantity.value) ?? 0))
const preview = computed(() => quick.value && Number.isSafeInteger(total.value) && total.value >= roleIds.value.length && roleIds.value.length > 1
  ? allocateQuickCoins({ amountCoins: total.value, quick: { ...quick.value, splitRoleIds: roleIds.value } }) : [])
const roleLabel = (id: string) => props.roles.find((role) => role.id === id)?.name ?? id

watch(open, (value) => {
  const source = pending.value ?? props.entry
  if (!value || !source) return
  if (!pending.value) error.value = ''
  date.value = source.occurredOn
  note.value = source.note
  direction.value = source.direction
  amount.value = String(source.amountCoins)
  name.value = source.quick?.name ?? ''
  price.value = source.quick ? String(source.quick.unitCoins) : ''
  quantity.value = source.quick ? String(source.quick.quantity) : ''
  roleIds.value = source.quick?.splitRoleIds?.slice() ?? (source.quick?.roleId ? [source.quick.roleId] : [])
}, { immediate: true })

function toggleRole(id: string, checked: boolean) {
  roleIds.value = checked ? [...roleIds.value, id] : roleIds.value.filter((value) => value !== id)
}

async function save() {
  if (busy.value || restoring.value) return
  let request = pending.value
  if (!request) {
    const source = props.entry
    if (!source) return
    const result = createEarningsEntry({ id: source.id, occurredOn: date.value, direction: direction.value,
      amountCoinsText: quick.value ? String(total.value) : amount.value, note: note.value })
    if ('error' in result) { error.value = '请检查日期、收支方向、金额和备注。'; return }
    if (quick.value && (!validName(name.value.trim()) || roleIds.value.length > total.value)) {
      error.value = '请输入有效的物品名称，并确保每个选中角色至少分得 1 币。'
      return
    }
    const ids = roleIds.value
    const allocation = ids.length > 1 ? { splitRoleIds: ids.slice() } : ids.length === 1 ? { roleId: ids[0] } : {}
    request = { ...result.entry, revision: source.revision ?? 0,
      ...(quick.value && { quick: { name: name.value.trim(), unitCoins: Number(price.value), quantity: Number(quantity.value), ...allocation } }) }
    pending.value = request
  }
  error.value = ''
  busy.value = true
  try {
    await props.store.correctEntry(request)
    pending.value = undefined
    open.value = false
    emit('corrected')
  } catch (cause) {
    if (cause === 'entry-conflict') {
      pending.value = undefined
      open.value = false
      emit('reload')
    } else {
      const known = ledgerErrorMessage(cause)
      if (known) pending.value = undefined
      error.value = known || '保存结果尚未确认，重试不会重复修改。'
    }
  } finally {
    busy.value = false
  }
}

function abandon() {
  pending.value = undefined
  open.value = false
  emit('reload')
}
</script>

<template>
  <Dialog v-model:open="open" title="更正收益流水" description="修改这一笔已保存的账目，不更改固定物品单价。" :dismissible="!locked">
    <form v-if="open" class="earnings-form earnings-correction" @submit.prevent="save">
      <fieldset class="earnings-fields" :disabled="locked">
        <label class="zj-field">
          <span class="zj-field-label">发生日期</span>
          <input v-model="date" class="zj-field-control" type="date" required autofocus />
        </label>
        <template v-if="quick">
          <TextField v-model="name" label="物品名称" maxlength="60" required />
          <TextField v-model="price" label="单价（梦幻币）" inputmode="numeric" required />
          <TextField v-model="quantity" label="数量" inputmode="numeric" required />
          <details v-if="roles.length">
            <summary>归属角色（{{ roleIds.length }} 人）</summary>
            <div class="earnings-actions">
              <Checkbox v-for="role in roles" :key="role.id" :label="role.name" :model-value="roleIds.includes(role.id)"
                :disabled="roleIds.length >= MAX_SPLIT_ROLES && !roleIds.includes(role.id)" @update:model-value="toggleRole(role.id, $event)" />
            </div>
          </details>
          <p v-if="preview.length">{{ preview.map((share) => `${roleLabel(share.id)}：${numberFormat.format(share.amountCoins)} 币`).join(' · ') }}</p>
        </template>
        <template v-else>
          <SelectField v-model="direction" label="收支方向" :options="[{ value: 'income', label: '收入' }, { value: 'expense', label: '支出' }]" />
          <TextField v-model="amount" label="金额（梦幻币）" inputmode="numeric" required />
        </template>
        <TextField v-model="note" label="备注" :maxlength="MAX_EARNINGS_NOTE_LENGTH" />
      </fieldset>
      <p v-if="error" class="earnings-feedback" role="alert">{{ error }}</p>
      <div class="earnings-actions">
        <Button variant="primary" type="submit" :loading="busy" :disabled="restoring">{{ pending ? '重试保存更正' : '保存更正' }}</Button>
        <Button v-if="pending" :disabled="busy" @click="abandon">放弃重试并核对流水</Button>
      </div>
    </form>
  </Dialog>
</template>

<style scoped>
.earnings-correction fieldset { min-inline-size: 0; border: 0; padding: 0; margin: 0; }
.earnings-correction details, .earnings-correction p { grid-column: 1 / -1; overflow-wrap: anywhere; }
</style>
