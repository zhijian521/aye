<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button, PageHeading, SelectField, SurfacePanel, TextField } from '../../../ui'
import resources from './resources.json'

const category = ref('全部')
const categories = ['全部', ...new Set(resources.map(([kind]) => kind))].map((value) => ({ value, label: value }))
const search = ref('')
const batchSize = 40
const limit = ref(batchSize)
const match = computed(() => {
  const key = search.value.trim().normalize('NFKC').toLowerCase()
  return resources.filter(([kind, name, detail]) => (category.value === '全部' || category.value === kind)
    && (!key || `${name} ${detail}`.normalize('NFKC').toLowerCase().includes(key)))
})
</script>

<template>
  <div class="workbench-view mh-tool">
    <PageHeading title="游戏资源" description="本地文字图鉴 · 查询装备、灵饰、召唤兽、门派与技能。不显示未经核验授权的图片。" />
    <SurfacePanel class="mh-tool-panel">
      <div class="mh-tool-fields">
        <SelectField v-model="category" label="资源分类" :options="categories" @update:model-value="limit = batchSize" />
        <TextField v-model="search" label="搜索名称或分类细节" maxlength="80" @update:model-value="limit = batchSize" />
      </div>
      <p role="status">{{ match.length }} 条匹配</p>
    </SurfacePanel>
    <SurfacePanel class="mh-tool-panel">
      <ul v-if="match.length" class="mh-tool-lines">
        <li v-for="[kind, name, detail] in match.slice(0, limit)" :key="`${kind}:${name}:${detail}`"><span>{{ name }}</span><small>{{ kind }}{{ detail ? ` · ${detail}` : '' }}</small></li>
      </ul>
      <p v-else>未找到相关资源。</p>
      <div v-if="limit < match.length" class="mh-tool-actions"><Button @click="limit += batchSize">查看更多</Button></div>
    </SurfacePanel>
  </div>
</template>
<style src="./tools.css" scoped></style>
