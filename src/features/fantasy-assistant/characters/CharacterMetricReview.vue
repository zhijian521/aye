<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { OcrEngine } from '../../../contracts/ocr'
import { t } from '../../../localization'
import { Button, Checkbox, Disclosure, FileField, TextareaField } from '../../../ui'
import { useScreenshotOcr } from '../recognition/use-screenshot-ocr'
import { reviewMetrics, screenshotText, type Change, type ReviewDraft } from './metric-review'

const props = defineProps<{ draft: ReviewDraft; engine?: OcrEngine; disabled: boolean }>()
const emit = defineEmits<{ apply: [changes: Change[]] }>()
const { file, busy, result, message, choose, recognize, cancel } = useScreenshotOcr(() => props.engine)
const text = ref('')
const error = ref('')
const open = ref(false)
const review = ref<(Change & { checked: boolean })[]>([])
const selected = computed(() => review.value.filter(change => change.checked))
const mismatch = ref(false)

function clearReview() {
  review.value = []
  mismatch.value = false
  error.value = ''
}
function reset() {
  choose(null)
  text.value = ''
  clearReview()
}
watch(open, value => { if (!value) reset() })
watch(() => [props.draft.name, props.draft.server, props.draft.gameId, props.draft.level, props.draft.school, props.draft.metrics], clearReview, { deep: true })

function analyze() {
  clearReview()
  try {
    const changes = reviewMetrics(text.value, props.draft)
    if (!changes.length) error.value = t('fantasy.metrics.unmatched')
    mismatch.value = changes.some(change => !change.checked)
    review.value = changes
  } catch { error.value = t('fantasy.metrics.badText') }
}
async function readImage() {
  clearReview()
  await recognize('zh-Hans-CN')
  if (!result.value) return
  text.value = screenshotText(result.value.lines)
  analyze()
}
function apply() {
  emit('apply', selected.value)
  open.value = false
}
</script>

<template>
  <Disclosure v-model:open="open" :summary="t('fantasy.metrics.ocr')">
    <div class="import-panel" @paste="event => {
      const image = event.clipboardData?.files[0]
      if (engine && image && !disabled) { event.preventDefault(); reset(); choose(image) }
    }">
      <div v-if="engine" class="actions">
        <FileField :model-value="file" :label="t('fantasy.metrics.file')" accept="image/png,image/jpeg" :disabled="disabled"
          @update:model-value="value => { reset(); choose(value) }" />
        <Button v-if="busy" @click="cancel">{{ t('fantasy.metrics.stop') }}</Button>
        <Button v-else :disabled="disabled || !file" @click="readImage">{{ t('fantasy.metrics.recognize') }}</Button>
      </div>
      <p v-if="message" role="status">{{ message }}</p>
      <TextareaField v-model="text" :label="t('fantasy.metrics.text')" :rows="3" maxlength="16000" :disabled="busy || disabled" @input="clearReview" />
      <p v-if="error" role="status">{{ error }}</p>
      <p v-if="mismatch" role="status">{{ t('fantasy.metrics.mismatch') }}</p>
      <div v-if="review.length" class="changes">
        <div v-for="change in review" :key="change.key" class="change">
          <Checkbox v-model="change.checked" :label="change.name" :disabled="disabled" />
          <span>{{ change.before ?? '—' }}</span><span aria-hidden="true">→</span><span>{{ change.after }}</span>
        </div>
      </div>
      <div class="actions">
        <Button v-if="!review.length" :disabled="disabled || busy || !text.trim()" @click="analyze">{{ t('fantasy.metrics.review') }}</Button>
        <template v-else>
          <Button variant="primary" :disabled="disabled || !selected.length" @click="apply">{{ t('fantasy.metrics.apply') }}</Button>
          <Button :disabled="disabled" @click="reset">{{ t('fantasy.metrics.discard') }}</Button>
        </template>
      </div>
    </div>
  </Disclosure>
</template>

<style scoped>
.import-panel, .changes { display: grid; gap: 10px; min-width: 0; }
.import-panel { padding: 12px; border-radius: var(--zj-radius); background: var(--mh-tool-highlight); font-size: 13px; }
.import-panel p { margin: 0; }
.actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.actions .zj-field { flex: 1 1 260px; min-width: 0; }
.change { display: grid; align-items: center; grid-template-columns: 1fr minmax(0, 7em) auto minmax(0, 7em); gap: 10px; font-variant-numeric: tabular-nums; }
.change span { text-align: end; }
.change span:not(:last-child) { color: var(--zj-muted); }
</style>
