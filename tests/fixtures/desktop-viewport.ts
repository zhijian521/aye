import config from '../../src-tauri/tauri.conf.json' with { type: 'json' }

const main = config.app.windows.find(window => window.label === 'main')!
export const minimumViewport = { width: main.minWidth, height: main.minHeight }
