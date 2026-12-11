import { createApp, watch } from 'vue'
import './ui/theme.css'
import './app/theme.css'
import { findPalette } from './features/settings/theme-catalog'
import { selectedTheme } from './features/settings/theme-preferences'
import App from './app/App.vue'

// Apply the persisted palette before the first render; switching only changes CSS.
watch(selectedTheme, (theme) => {
  const root = document.documentElement
  root.dataset.ayeTheme = theme
  root.dataset.ayeMode = findPalette(theme)?.mode ?? 'light'
}, { immediate: true, flush: 'sync' })

createApp(App).mount('#app')
