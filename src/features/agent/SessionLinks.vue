<script setup lang="ts">
import { t } from '../../localization'
import { ZhijianIcons } from '../../ui'
defineProps<{
  label: string
  items: readonly { id: string; title: string; status?: string; pinned?: boolean }[]
  selected?: string
  disabled?: boolean
  empty?: string
}>()
const emit = defineEmits<{ select: [id: string]; menu: [event: MouseEvent | KeyboardEvent, id: string] }>()
</script>

<template>
  <ul v-if="items.length || empty || $slots.actions" class="session-links" :aria-label="label">
    <li v-if="!items.length && empty" class="session-empty">{{ empty }}</li>
    <li v-for="item in items" :key="item.id" class="session-row" :class="{ 'is-current': selected === item.id }">
      <button type="button" class="session-link" :disabled="disabled" :title="item.title" :data-session-id="item.id"
        :aria-current="selected === item.id ? 'true' : undefined" @click="emit('select', item.id)" @contextmenu="emit('menu', $event, item.id)" @keydown="emit('menu', $event, item.id)">
        <ZhijianIcons.MapPinIcon v-if="item.pinned" class="zj-icon session-pin" :title="t('agent.nav.pinned')" aria-hidden="true" />
        <span class="session-title">{{ item.title }}</span>
        <small v-if="item.status" class="session-status">{{ item.status }}</small>
      </button>
      <slot name="item-actions" :id="item.id" :title="item.title" />
    </li>
    <li v-if="$slots.actions" class="session-actions"><slot name="actions" /></li>
  </ul>
</template>

<style scoped>
.session-links {
  display: grid;
  gap: 2px;
  min-inline-size: 0;
  margin-block: 2px 6px;
  margin-inline: 14px 0;
  padding: 0;
  padding-inline-start: 9px;
  border-inline-start: 1px solid var(--zj-border);
  list-style: none;
}
.session-links > li { min-inline-size: 0; }
.session-link, .session-empty {
  min-block-size: 30px;
  padding: 4px 7px;
  color: var(--zj-muted);
  font-size: var(--zj-text-caption, 12px);
  font-weight: 400;
}
.session-row { display: flex; align-items: center; border: 1px solid transparent; border-radius: var(--zj-radius); }
.session-pin { flex: none; inline-size: 12px; block-size: 12px; }
.session-link {
  display: flex;
  align-items: center;
  gap: 5px;
  inline-size: 100%;
  min-inline-size: 0;
  border: 0;
  border-radius: var(--zj-radius);
  background: transparent;
  text-align: start;
}
.session-link:disabled { opacity: .55; }
.session-row:is(:hover, .is-current, :has([aria-expanded='true'])) {
  background: var(--zj-panel-quiet-background);
  color: var(--zj-ink);
}
.session-row.is-current { border-color: var(--zj-border); }
.session-title {
  flex: 1;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-status {
  max-inline-size: 48%;
  overflow: hidden;
  color: var(--zj-muted);
  font-size: var(--zj-text-fine, 11px);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.session-empty { display: flex; align-items: center; }
.session-actions { padding-inline-start: 3px; }
@media (forced-colors: active) {
  .session-row.is-current { border-color: Highlight; }
}
</style>
