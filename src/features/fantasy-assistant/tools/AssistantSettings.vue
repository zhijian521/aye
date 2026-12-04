<script setup lang="ts">
import { ref } from 'vue'
import { Button, PageHeading, SurfacePanel, Switch } from '../../../ui'
import type { Alarms } from './alarms'

const { alarms } = defineProps<{ alarms: Alarms }>()
const emit = defineEmits<{ ledger: [] }>()
const { voiceEnabled } = alarms
const message = ref('')
function changeVoice(enabled: boolean) {
  message.value = alarms.setVoice(enabled) ? '' : '无法保存语音偏好。'
  if (enabled && !message.value && !alarms.voicePreview()) message.value = '当前运行环境不支持语音。'
}
</script>

<template>
  <div class="workbench-view mh-tool">
    <PageHeading title="梦幻助手设置" description="只影响本机梦幻助手，不更改工作台的外观或导航偏好。" />
    <SurfacePanel class="mh-tool-panel">
      <h2>提醒偏好</h2>
      <Switch label="闹钟与公告语音播报" :model-value="voiceEnabled" @update:model-value="changeVoice" />
      <p>仅在 Aye 开启、系统语音可用时生效。关闭语音后仍会显示提醒横幅。</p>
      <p v-if="message" role="alert">{{ message }}</p>
    </SurfacePanel>
    <SurfacePanel class="mh-tool-panel">
      <h2>本机收益数据</h2>
      <p>收益账本提供独立备份和恢复。当前备份不含其他梦幻助手模块。</p>
      <div class="mh-tool-actions"><Button @click="emit('ledger')">前往收益账本</Button></div>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>
