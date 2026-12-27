import { createApp, watchSyncEffect } from 'vue'
import './ui/theme.css'
import './app/theme.css'
import { applyAppearance } from './app/appearance'
import { getDraft, selectedTheme } from './features/settings/theme-preferences'
import App from './app/App.vue'
import { i18n, initializeLanguage } from './localization'

// Apply the persisted palette before the first render; switching only changes CSS.
watchSyncEffect(() => applyAppearance(selectedTheme.value, getDraft(selectedTheme.value)))

void initializeLanguage().then(() => {
    createApp(App).use(i18n).mount('#app')
})
