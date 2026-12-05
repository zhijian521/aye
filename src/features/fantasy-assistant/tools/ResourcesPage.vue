<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, Dialog, SelectField, SurfacePanel, TextField } from '../../../ui'
import resources from './resources.json'
import ToolHeading from './ToolHeading.vue'

const equipmentKinds: Record<string, string> = {
  toukui: '头盔', fachai: '发钗', kaijia: '铠甲', nvyi: '女衣', xiezi: '鞋子', xianglian: '项链', yaodai: '腰带',
  jiezhi: '戒指', ershi: '耳饰', peishi: '配饰', shouzhuo: '手镯',
}
const catalog = resources.map(([kind, name, detail], id) => {
  const [code, levelText = ''] = detail.split(' · ')
  const level = /^(\d+) 级$/.exec(levelText)?.[1] ?? ''
  const group = code === name ? '' : equipmentKinds[code] ?? code
  return { id, kind, name, detail: [group, levelText].filter(Boolean).join(' · '), group, level }
})
const category = ref('')
const group = ref('')
const level = ref('')
const search = ref('')
const picked = ref<typeof catalog[number]>()
const open = ref(false)
const batchSize = 40
const limit = ref(batchSize)
const options = (values: string[], label: string) => [{ value: '', label }, ...[...new Set(values.filter(Boolean))].map((value) => ({ value, label: value }))]
const categories = options(catalog.map(({ kind }) => kind), '全部')
const categoryItems = computed(() => catalog.filter(({ kind }) => !category.value || category.value === kind))
const groups = computed(() => options(categoryItems.value.map((item) => item.group), '全部分组'))
const levels = computed(() => options(categoryItems.value.map((item) => item.level).sort((a, b) => Number(a) - Number(b)), '全部等级'))
const match = computed(() => {
  const key = search.value.trim().normalize('NFKC').toLowerCase()
  return categoryItems.value.filter((item) => (!group.value || group.value === item.group) && (!level.value || level.value === item.level)
    && (!key || `${item.name} ${item.detail}`.normalize('NFKC').toLowerCase().includes(key)))
})
const sections = computed(() => {
  const result = new Map<string, typeof catalog>()
  for (const item of match.value.slice(0, limit.value)) {
    const section = result.get(item.kind) ?? []
    section.push(item)
    result.set(item.kind, section)
  }
  return result
})

defineProps<{ back?: () => void }>()
</script>

<template>
  <div class="workbench-view mh-tool">
    <ToolHeading :back="back" title="游戏资源" description="装备、灵饰、召唤兽、门派与技能图鉴。" />
    <SurfacePanel class="mh-tool-panel" variant="quiet">
      <div class="mh-tool-fields">
        <TextField v-model="search" label="搜索名称或分类细节" maxlength="80" @update:model-value="limit = batchSize" />
        <SelectField v-model="category" label="资源分类" :options="categories" @update:model-value="group = ''; level = ''; limit = batchSize" />
        <SelectField v-if="groups.length > 1" v-model="group" label="分组" :options="groups" @update:model-value="limit = batchSize" />
        <SelectField v-if="levels.length > 1" v-model="level" label="等级" :options="levels" @update:model-value="limit = batchSize" />
      </div>
      <p role="status">{{ match.length }} 条匹配</p>
    </SurfacePanel>
    <SurfacePanel v-for="[kind, items] in sections" :key="kind" as="section" :aria-label="kind" class="mh-tool-panel" variant="quiet">
      <h2>{{ kind }}</h2>
      <ul class="resource-cards mh-tool-list">
        <li v-for="item in items" :key="item.id">
          <button type="button" aria-haspopup="dialog" @click="picked = item; open = true"><span>{{ item.name }}</span><small v-if="item.detail">{{ item.detail }}</small></button>
        </li>
      </ul>
    </SurfacePanel>
    <p v-if="!match.length">未找到相关资源。</p>
    <div v-if="limit < match.length" class="mh-tool-actions"><Button @click="limit += batchSize">显示更多（剩 {{ match.length - limit }} 条）</Button></div>
    <Dialog v-model:open="open" :title="picked?.name || '资源详情'" :description="picked?.kind">
      <p>{{ picked?.detail || '本地图鉴仅收录此条目的名称与分类。' }}</p>
    </Dialog>
  </div>
</template>
<style src="./tools.css" scoped></style>

<style scoped>
.resource-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 128px), 1fr)); gap: 7px; }
.resource-cards button { display: grid; gap: 4px; align-content: start; inline-size: 100%; block-size: 100%; padding: 8px; border: 1px solid var(--zj-border); border-radius: var(--zj-radius); background: transparent; color: inherit; cursor: pointer; text-align: start; }
.resource-cards button:hover { background: #ffffff25; }
</style>
