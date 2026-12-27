// npm install 后自动启用项目的提交钩子，并登记整仓库重排的提交。已有其他设置时保留并提示。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const hooks = '.dev/hooks'
const blameIgnore = '.git-blame-ignore-revs'

function get(key, ...scope) {
    try {
        return execFileSync('git', ['config', ...scope, '--get', key], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()
    } catch (error) {
        if (error.status === 1) return ''
        throw error
    }
}

function configure(key, value) {
    const configured = get(key)
    if (configured === value) return
    // 只升级当前工作树中项目自己设置的旧路径，尊重自定义钩子。
    const upgrade =
        key === 'core.hooksPath' &&
        configured === '.githooks' &&
        [get(key, '--worktree'), get(key, '--local')].includes(configured)
    if (configured && !upgrade) {
        console.log(
            `已保留现有设置 ${key}=${configured}；如需使用项目设置，请运行 git config --worktree ${key} ${value}`,
        )
        return
    }
    execFileSync('git', ['config', '--worktree', key, value], { stdio: 'ignore' })
    console.log(`已设置 ${key}=${value}`)
}

try {
    configure('core.hooksPath', hooks)
    // 未设置逐行历史的忽略文件时才登记，不改动用户自己的配置。
    if (existsSync(new URL('../../' + blameIgnore, import.meta.url))) configure('blame.ignoreRevsFile', blameIgnore)
} catch {
    console.log('当前目录不是 Git 仓库，跳过提交钩子安装')
}
