import { defineConfig } from '@playwright/test'
import { logicSpecs } from '../scripts/module-catalog.mjs'

// 只运行带 @logic 标签的用例：直接调用源码，不启动开发服务，也不安装浏览器。
export default defineConfig({
    testDir: '../tests',
    testMatch: logicSpecs.map((file) => `**/${file}.spec.ts`),
    outputDir: '../output/tests/logic',
})
