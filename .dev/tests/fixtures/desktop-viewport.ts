import config from '../../../app/src-tauri/tauri.conf.json' with { type: 'json' }

const main = config.app.windows.find((window) => window.label === 'main')!
export const minimumViewport = { width: main.minWidth, height: main.minHeight }
export const compactViewport = { width: 1200, height: 760 }
export const standardViewport = { width: main.width, height: main.height }
