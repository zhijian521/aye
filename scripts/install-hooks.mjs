// npm install 后自动启用项目的提交钩子。已有其他钩子目录时保留原设置并提示。
import { execFileSync } from 'node:child_process'

const hooks = '.githooks'

function current() {
    try {
        return execFileSync('git', ['config', '--get', 'core.hooksPath'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()
    } catch (error) {
        if (error.status === 1) return ''
        throw error
    }
}

try {
    const configured = current()
    if (configured === hooks) process.exitCode = 0
    else if (configured) {
        console.log(`已保留现有提交钩子目录 ${configured}；如需使用项目钩子，请运行 git config core.hooksPath ${hooks}`)
    } else {
        execFileSync('git', ['config', 'core.hooksPath', hooks], { stdio: 'ignore' })
        console.log('已启用项目提交钩子 ' + hooks)
    }
} catch {
    console.log('当前目录不是 Git 仓库，跳过提交钩子安装')
}
