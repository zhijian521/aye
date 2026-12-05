<script setup lang="ts">
import { ref } from 'vue'
import { Button, PageHeading, SurfacePanel, Switch } from '../../../ui'
import type { Alarms } from './alarms'

const { alarms } = defineProps<{ alarms: Alarms }>()
const emit = defineEmits<{ ledger: []; ocr: [] }>()
const { voiceEnabled } = alarms
const message = ref('')
function changeVoice(enabled: boolean) {
  message.value = alarms.setVoice(enabled) ? '' : '无法保存语音偏好。'
  if (enabled && !message.value && !alarms.voicePreview()) message.value = '当前运行环境不支持语音。'
}
</script>

<template>
  <div class="workbench-view mh-tool">
    <PageHeading title="梦幻助手设置" />
    <SurfacePanel as="section" class="mh-tool-panel" variant="quiet" aria-labelledby="assistant-ocr">
      <h2 id="assistant-ocr">文字识别</h2>
      <div class="settings-row">
        <div><h3>本机 OCR</h3><p>在 Windows 桌面版测试截图识别和文字匹配。不上传截图。</p></div>
        <Button @click="emit('ocr')">打开 OCR 与匹配</Button>
      </div>
    </SurfacePanel>
    <SurfacePanel as="section" class="mh-tool-panel" variant="quiet" aria-labelledby="assistant-voice">
      <h2 id="assistant-voice">提醒偏好</h2>
      <div class="settings-row">
        <div><h3>闹钟与公告语音播报</h3><p>仅在 Aye 开启且系统语音可用时生效；关闭后仍显示提醒横幅。</p></div>
        <Switch label="语音播报" :model-value="voiceEnabled" @update:model-value="changeVoice" />
      </div>
      <p v-if="message" role="alert">{{ message }}</p>
    </SurfacePanel>
    <SurfacePanel as="section" class="mh-tool-panel" variant="quiet" aria-labelledby="assistant-data">
      <h2 id="assistant-data">数据</h2>
      <div class="settings-row">
        <div><h3>本机收益数据</h3><p>收益账本支持独立备份和恢复，备份不含其他助手模块。</p></div>
        <Button @click="emit('ledger')">前往收益账本</Button>
      </div>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>

<style scoped>
.settings-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; padding-block: 9px 0; border-block-start: 1px solid var(--zj-border); }
.settings-row h3 { margin: 0 0 5px; font-size: 14px; }
.settings-row p { color: var(--zj-muted); font-size: 13px; }
</style>
