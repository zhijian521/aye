<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button, InlineNotice, SurfacePanel, TextField } from '../../ui'
import { errorMessage, type Account } from './account'

const { account } = defineProps<{ account: Account }>()
const { serviceOrigin } = account
const draft = ref(serviceOrigin.value)
const busy = ref(false)
const message = ref('')
const error = ref('')
const changed = computed(() => draft.value.trim() !== serviceOrigin.value)
watch(serviceOrigin, origin => { draft.value = origin })

async function apply(save: boolean) {
  if (busy.value) return
  busy.value = true
  message.value = error.value = ''
  try {
    if (save) {
      account.setService(draft.value)
      draft.value = serviceOrigin.value
      message.value = '服务地址已保存。若此前已登录，请在新服务重新登录。'
    } else {
      await account.testService(draft.value)
      message.value = '已连接到 Aye v1 服务。测试不会保存地址或发送登录信息。'
    }
  } catch (cause) { error.value = errorMessage(cause) }
  finally { busy.value = false }
}
</script>

<template>
  <SurfacePanel as="section" variant="quiet" class="service-panel" aria-labelledby="service-title">
    <div class="service-heading">
      <h2 id="service-title">服务连接</h2>
      <p>{{ serviceOrigin ? '自定义服务' : account.sameOrigin ? '当前站点服务' : '未配置 · 离线使用' }}</p>
    </div>
    <form class="service-form" @submit.prevent="apply(true)">
      <TextField v-model="draft" label="服务地址" placeholder="https://aye.example.com" inputmode="url" autocomplete="off"
        spellcheck="false" maxlength="300" :disabled="busy"
        :description="account.sameOrigin ? '填服务根地址，不需要加 /api/v1；留空使用当前站点。请只连接你信任的服务。' : '填服务根地址，不需要加 /api/v1；留空使用离线模式。请只连接你信任的服务。'"
        @input="message = error = ''" />
      <div class="service-actions">
        <Button type="submit" variant="primary" :disabled="busy || !changed">保存地址</Button>
        <Button :disabled="busy || (!draft.trim() && !account.sameOrigin)" @click="apply(false)">测试连接</Button>
      </div>
      <InlineNotice v-if="error" role="alert" tone="danger">{{ error }}</InlineNotice>
      <InlineNotice v-else-if="message || busy" role="status">{{ busy ? '正在处理…' : message }}</InlineNotice>
    </form>
  </SurfacePanel>
</template>

<style scoped>
.service-panel { --zj-panel-padding: 18px; display: grid; gap: 14px; margin-block-start: 16px; }
.service-heading, .service-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.service-heading { justify-content: space-between; }
.service-heading h2 { margin: 0; font-size: 16px; }
.service-heading p { margin: 0; color: var(--zj-muted); font-size: 12px; }
.service-form { display: grid; gap: 12px; }
</style>
