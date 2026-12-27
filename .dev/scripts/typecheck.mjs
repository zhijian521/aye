import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const projects = [
    { name: '应用', tool: 'vue-tsc/bin/vue-tsc.js', config: 'app/tsconfig.json' },
    { name: '用例', tool: 'typescript/bin/tsc', config: '.dev/tests/tsconfig.workbench.json' },
]

// Both projects inherit the app config. Never share build info with the library or a release build.
export function typeChecks(incremental, read = (path) => readFileSync(new URL('../../' + path, import.meta.url))) {
    return projects.map(({ name, tool, config }) => {
        const args = ['node_modules/' + tool, '--noEmit', '-p', config]
        if (!incremental) return { name, args }

        const hash = createHash('sha256').update(process.version)
        for (const path of new Set([
            'package-lock.json',
            'node_modules/typescript/package.json',
            'node_modules/vue-tsc/package.json',
            'app/tsconfig.json',
            config,
        ])) {
            hash.update(path).update(read(path))
        }
        const cache = `node_modules/.cache/aye/${config.split('/').pop()}-${hash.digest('hex').slice(0, 16)}.tsbuildinfo`
        return { name, args: [...args, '--incremental', '--tsBuildInfoFile', cache], cache }
    })
}
