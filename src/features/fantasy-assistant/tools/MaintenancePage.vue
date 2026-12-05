<script setup lang="ts">
import { ref } from 'vue'
import { Button, SurfacePanel } from '../../../ui'
import ToolHeading from './ToolHeading.vue'

defineProps<{ back?: () => void; openOfficial?: () => Promise<void> }>()
const officialUrl = 'https://xyq.163.com/news/update/'
const error = ref('')
async function openPage(openOfficial: () => Promise<void>) {
  error.value = ''
  try { await openOfficial() }
  catch { error.value = `系统浏览器未打开。可手动访问 ${officialUrl}` }
}
</script>

<template>
  <div class="workbench-view mh-tool">
    <ToolHeading :back="back" title="维护公告" description="查看网易发布的更新与维护公告。Aye 不保存公告，也不在应用内加载外部网页。" />
    <SurfacePanel class="mh-tool-panel">
      <h2>网易梦幻西游 · 更新公告</h2>
      <p>公告及实际维护时间以官网为准。</p>
      <div class="mh-tool-actions">
        <Button v-if="openOfficial" variant="primary" @click="openPage(openOfficial)">在系统浏览器打开</Button>
        <a v-else :href="officialUrl" target="_blank" rel="noopener noreferrer">在新标签页打开官网公告</a>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>
