<script setup lang="ts">
import { computed, onUnmounted, ref, useTemplateRef } from 'vue'

import { Button, PageHeading, SurfacePanel } from '../../ui'
import { MAX_PREVIEW_BYTES, MAX_PREVIEW_MIB, previewLedger } from './ledger-preview'
import type { LedgerPreviewResult } from './ledger-preview'

const chooseButton = useTemplateRef('chooseLedger')
const fileInput = useTemplateRef('ledgerFile')
const fileName = ref('')
const result = ref<LedgerPreviewResult>()
const reading = ref(false)
let readSequence = 0

const preview = computed(() => result.value && 'preview' in result.value ? result.value.preview : undefined)
const error = computed(() => result.value && 'error' in result.value ? result.value.error : '')
const bookLabels = { income: '收益流水', accounts: '账号账本' }
const amountFormat = new Intl.NumberFormat('zh-CN')
const books = computed(() => preview.value ? [
  { id: 'game-income', title: '收益流水 · 梦幻币', currency: 'cash', ...preview.value.income },
  { id: 'cash-account', title: '账号账本 · 梦幻币', currency: 'cash', ...preview.value.accounts.cash },
  { id: 'rmb-account', title: '账号账本 · 人民币', currency: 'rmb', ...preview.value.accounts.rmb },
] as const : [])

function formatAmount(units: bigint, currency: 'cash' | 'rmb') {
  if (currency === 'cash') return `${amountFormat.format(units)} 币`
  const absolute = units < 0n ? -units : units
  const fraction = (absolute % 100n).toString().padStart(2, '0')
  return `${units < 0n ? '-' : ''}${amountFormat.format(absolute / 100n)}.${fraction} 元`
}

async function readFile() {
  const input = fileInput.value
  const file = input?.files?.[0]
  if (!input || !file) return

  input.value = ''
  fileName.value = file.name

  const sequence = ++readSequence
  result.value = undefined
  if (file.size > MAX_PREVIEW_BYTES) {
    reading.value = false
    result.value = { error: `文件超过 ${MAX_PREVIEW_MIB} MiB，当前预览无法读取这么大的账本。` }
    return
  }
  reading.value = true

  try {
    const text = await file.text()
    if (sequence === readSequence) result.value = previewLedger(text)
  } catch {
    if (sequence === readSequence) result.value = { error: '无法读取所选文件，请重新选择。' }
  } finally {
    if (sequence === readSequence) reading.value = false
  }
}

function clearPreview() {
  readSequence += 1
  reading.value = false
  result.value = undefined
  fileName.value = ''
  chooseButton.value?.focus()
}

onUnmounted(() => { readSequence += 1 })
</script>

<template>
  <div class="workbench-view ledger-view">
    <PageHeading title="收益账本导入预览" description="读取旧版梦幻助手导出的 JSON，核对账目，不写入 Aye。" />

    <SurfacePanel as="section" class="ledger-panel" variant="quiet" aria-labelledby="ledger-file-title">
      <h2 id="ledger-file-title">选择账本文件</h2>
      <p id="ledger-file-hint" class="ledger-note">
        在 Rust/Tauri 版梦幻助手中打开「设置 → 导出账本到文件」。仅支持 v1 / v2 备份，最大 {{ MAX_PREVIEW_MIB }} MiB；文件只在当前页面读取，不保存、不上传。
      </p>
      <div class="ledger-controls">
        <input ref="ledgerFile" type="file" accept=".json,application/json" hidden @change="readFile" />
        <button ref="chooseLedger" class="ledger-choose" type="button" aria-describedby="ledger-file-hint"
          @click="fileInput?.click()">选择 JSON 文件</button>
        <span v-if="fileName" class="ledger-filename" dir="auto">{{ fileName }}</span>
        <Button v-if="reading || result" variant="ghost" @click="clearPreview">清除预览</Button>
      </div>
      <p class="ledger-status" role="status">{{ reading ? '正在读取账本…' : preview ? `已读取 v${preview.format} 备份：${preview.totalCount} 笔记录，其中 ${preview.totalCount - preview.excludedCount} 笔计入汇总。` : '' }}</p>
      <p v-if="error" class="ledger-feedback" role="alert">{{ error }}</p>
    </SurfacePanel>

    <SurfacePanel v-if="preview" as="section" class="ledger-panel" variant="quiet" aria-labelledby="ledger-summary-title">
      <h2 id="ledger-summary-title">账本汇总</h2>
      <p class="ledger-note">账目日期：{{ preview.firstDay ? `${preview.firstDay} 至 ${preview.lastDay}` : '没有可汇总的账目' }}</p>
      <div class="ledger-books">
        <section v-for="book in books" :key="book.id" class="ledger-book" :aria-labelledby="book.id">
          <h3 :id="book.id">{{ book.title }}</h3>
          <dl>
            <div><dt>笔数</dt><dd>{{ amountFormat.format(book.count) }} 笔</dd></div>
            <div><dt>收入</dt><dd>{{ formatAmount(book.income, book.currency) }}</dd></div>
            <div><dt>支出</dt><dd>{{ formatAmount(book.expense, book.currency) }}</dd></div>
            <div class="ledger-net"><dt>净额</dt><dd>{{ formatAmount(book.income - book.expense, book.currency) }}</dd></div>
          </dl>
        </section>
      </div>
      <p class="ledger-note">账号账本可能包含旧版自动同步的收益。两本账分开核对，不合并金额。</p>
    </SurfacePanel>

    <SurfacePanel v-if="preview?.excludedCount" as="section" class="ledger-panel" variant="quiet" aria-labelledby="ledger-issues-title">
      <h2 id="ledger-issues-title">未计入汇总：{{ preview.excludedCount }} 笔</h2>
      <ul class="ledger-issues">
        <li v-for="issue in preview.issues" :key="`${issue.book}-${issue.row}`">
          {{ bookLabels[issue.book] }}第 {{ issue.row }} 条：{{ issue.reason }}
        </li>
      </ul>
      <p v-if="preview.excludedCount > preview.issues.length" class="ledger-note">仅列出前 {{ preview.issues.length }} 条异常。</p>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.ledger-view {
  --zj-heading-muted: var(--zj-ink);
  display: grid;
  gap: 16px;
}
.ledger-panel {
  --zj-panel-padding: 16px;
}
.ledger-panel h2,
.ledger-book h3 {
  margin: 0;
  font-size: 15px;
}
.ledger-note,
.ledger-status,
.ledger-feedback {
  margin: 6px 0 0;
  font-size: 13px;
  line-height: 1.6;
}
.ledger-status:empty {
  margin: 0;
}
.ledger-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-block: 12px 2px;
}
.ledger-choose {
  min-block-size: 34px;
  padding-inline: 12px;
  border: 0;
  border-radius: var(--zj-radius);
  background: #424746;
  color: #f1f4f2;
  font-size: 13px;
  cursor: pointer;
}
.ledger-choose:hover {
  background: #505654;
}
.ledger-filename {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
  font-size: 13px;
}
.ledger-feedback {
  padding: 6px 10px;
  border-inline-start: 2px solid currentColor;
  background: #ffffff30;
}
.ledger-books {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 10.5rem), 1fr));
  gap: 14px;
  margin-block: 12px;
}
.ledger-book {
  min-inline-size: 0;
  padding: 10px;
  border: 1px solid var(--zj-border);
  border-radius: var(--zj-radius);
  background: #ffffff19;
}
.ledger-book h3,
.ledger-book dl {
  font-size: 13px;
}
.ledger-book dl {
  margin: 8px 0 0;
}
.ledger-book dl > div {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: 8px;
  padding-block: 4px;
}
.ledger-book dd {
  margin: 0;
  text-align: end;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.ledger-net {
  border-block-start: 1px solid var(--zj-border);
}
.ledger-issues {
  margin: 6px 0 0;
  padding-inline-start: 1.3em;
  font-size: 13px;
  line-height: 1.65;
}
</style>
