<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button, InlineNotice, StatusBadge, SurfacePanel, TextField, ZhijianIcons } from '../../ui'
import { errorMessage, type Account } from './account'

const { account } = defineProps<{ account: Account }>()
const { serviceOrigin, user } = account
const draft = ref(serviceOrigin.value)
const testing = ref(false)
const feedback = ref<{ tone: 'success' | 'danger'; text: string }>()
const changed = computed(() => draft.value.trim() !== serviceOrigin.value)
const connection = computed(() => serviceOrigin.value ? '自建服务' : account.sameOrigin ? '当前站点' : '离线模式')
const activeAddress = computed(() => serviceOrigin.value || (account.sameOrigin ? window.location.origin : '未配置服务地址'))

watch(draft, () => { feedback.value = undefined }, { flush: 'sync' })
watch(serviceOrigin, origin => { draft.value = origin })

async function testConnection() {
  if (testing.value || (!draft.value.trim() && !account.sameOrigin)) return
  const address = draft.value
  testing.value = true
  feedback.value = undefined
  try {
    await account.testService(address)
    if (draft.value === address) feedback.value = { tone: 'success', text: '已连接到 Aye v1。测试不会保存地址。' }
  } catch (cause) {
    if (draft.value === address) feedback.value = { tone: 'danger', text: errorMessage(cause) }
  } finally { testing.value = false }
}

function saveAddress() {
  if (testing.value || !changed.value) return
  try {
    const signedIn = !!user.value
    account.setService(draft.value)
    draft.value = serviceOrigin.value
    feedback.value = { tone: 'success', text: signedIn && !user.value ? '地址已保存，请在新服务重新登录。' : '服务地址已保存。' }
  } catch (cause) { feedback.value = { tone: 'danger', text: errorMessage(cause) } }
}
</script>

<template>
  <div class="service-grid">
    <SurfacePanel as="section" variant="quiet" class="service-card" aria-labelledby="service-title">
      <header class="service-heading">
        <span class="service-mark"><ZhijianIcons.ServersIcon /></span>
        <div class="service-heading-copy">
          <h2 id="service-title">服务连接</h2>
          <p>设置登录、注册和账号管理使用的后台服务。</p>
        </div>
      </header>
      <form class="service-form" @submit.prevent="saveAddress">
        <TextField v-model="draft" label="服务地址" placeholder="https://aye.example.com" inputmode="url" autocomplete="off"
          spellcheck="false" maxlength="300" :disabled="testing"
          :description="`填写信任的服务根地址，无需 /api/v1。${account.sameOrigin ? '留空使用当前站点。' : '留空则离线使用。'}`" />
        <div class="service-footer">
          <p v-if="user">切换服务地址后需要重新登录。</p>
          <div class="service-actions">
            <Button variant="outline" :loading="testing" :disabled="!draft.trim() && !account.sameOrigin" @click="testConnection">
              {{ testing ? '正在测试…' : '测试连接' }}
            </Button>
            <Button type="submit" variant="primary" :disabled="testing || !changed">保存地址</Button>
          </div>
        </div>
        <InlineNotice v-if="feedback" :role="feedback.tone === 'danger' ? 'alert' : 'status'" :tone="feedback.tone">
          {{ feedback.text }}
        </InlineNotice>
      </form>
    </SurfacePanel>

    <SurfacePanel as="section" variant="quiet" class="service-card" aria-labelledby="connection-title">
      <header class="service-heading connection-heading">
        <div class="service-heading-copy">
          <h2 id="connection-title">当前配置</h2>
          <p>保存地址后才会切换服务。</p>
        </div>
        <StatusBadge variant="raised">{{ connection }}</StatusBadge>
      </header>
      <dl class="connection-details">
        <dt>生效地址</dt>
        <dd>{{ activeAddress }}</dd>
      </dl>
      <p>{{ serviceOrigin || account.sameOrigin ? '本机功能不受服务切换影响。' : '配置服务后可登录，本机功能仍可离线使用。' }}</p>
    </SurfacePanel>
  </div>
</template>

<style scoped>
.service-grid { display: grid; gap: 14px; margin-block-start: 20px; }
@container general-settings (min-width: 46rem) {
  .service-grid { grid-template-columns: minmax(0, 5fr) minmax(0, 3fr); }
}
.service-card { --zj-panel-padding: clamp(12px, 3vw, 20px); --zj-panel-quiet-background: #ffffff10; }
.service-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; }
.service-mark { display: grid; flex: none; place-items: center; inline-size: 38px; block-size: 38px; border-radius: 10px; background: var(--zj-search-inset, #191a1a0d); box-shadow: inset 0 1px 2px #20252126, inset 0 -1px #ffffff24; }
.service-mark svg { inline-size: 23px; block-size: 23px; }
.service-heading-copy { flex: 1 1 11rem; min-inline-size: 0; }
.service-heading h2 { margin: 0 0 2px; font-size: 16px; font-weight: 400; }
.service-card p { margin: 0; color: var(--zj-heading-muted, #3b3d3b); font-size: 12px; line-height: 1.5; }
.connection-heading { min-block-size: 38px; }
.connection-heading .service-heading-copy { flex-basis: 7rem; }
.connection-details {
  display: grid;
  gap: 4px;
  margin: 14px 0 10px;
  padding: 10px 12px;
  border-radius: var(--zj-radius, 10px);
  background: var(--zj-search-inset, #191a1a0d);
  box-shadow: inset 0 1px 2px #20252126, inset 0 -1px #ffffff24;
}
.connection-details dt { color: var(--zj-heading-muted, #3b3d3b); font-size: 12px; }
.connection-details dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.service-form { display: grid; gap: 14px; padding-block-start: 14px; margin-block-start: 14px; border-block-start: 1px solid var(--zj-border); }
.service-footer, .service-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.service-footer { justify-content: space-between; }
.service-actions { margin-inline-start: auto; gap: 8px; }
</style>
