import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

import { createAdmin } from './modules/admin/credentials.js'
import { migrateDatabase } from './platform/migrations.js'
import { openDatabase } from './db.js'
import { password, username } from './security.js'

async function run() {
    if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2) {
        throw new Error('请在交互终端运行 npm run admin:init，不要通过参数或管道传密码。')
    }
    if (!process.env.MYSQL_HOST || !process.env.MYSQL_DATABASE) throw new Error('请先填写服务端 .env 中的数据库配置。')

    // readline 保留编辑和退格能力；输入密码时丢弃所有屏幕回显。
    let hidden = false
    const output = new Writable({
        write(chunk, _encoding, done) {
            if (!hidden) process.stdout.write(chunk)
            done()
        },
    })
    const rl = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
    const stop = new AbortController()
    rl.on('SIGINT', () => stop.abort())
    rl.on('close', () => stop.abort())
    async function ask(label: string, secret = false) {
        stop.signal.throwIfAborted()
        // 密码提示独占一行；普通提示交给 readline，避免空提示重绘时擦掉说明。
        if (secret) console.info(label)
        hidden = secret
        try {
            return await rl.question(secret ? '' : label, { signal: stop.signal })
        } finally {
            hidden = false
            if (secret) process.stdout.write('\r\n')
        }
    }

    let name: string
    let pass: string
    try {
        console.info(
            `目标 MySQL：${process.env.MYSQL_HOST}:${process.env.MYSQL_PORT ?? 3306} / ${process.env.MYSQL_DATABASE}`,
        )
        console.info('将补建缺失的账号表并新增管理员，不覆盖同名账号。')
        const user = username.safeParse(await ask('管理员用户名：'))
        if (!user.success) throw new Error('用户名需为 3–48 位字母、数字、点、下划线或连字符。')
        name = user.data
        pass = await ask('管理员密码（12–128 位，不回显）：', true)
        if (!password.safeParse(pass).success) throw new Error('密码长度应为 12–128 位。')
        if (pass !== (await ask('再次输入密码：', true))) throw new Error('两次密码不一致，未写入数据库。')
        console.info(`密码已确认。即将在上述数据库创建管理员 ${name}。`)
        while (true) {
            const choice = (await ask('输入 YES 创建，输入 NO 取消：')).trim().toUpperCase()
            if (choice === 'YES') break
            if (choice === 'NO') {
                console.info('已取消，未写入数据库。')
                return
            }
            console.info('尚未执行。请明确输入 YES 或 NO，再按回车。')
        }
    } finally {
        rl.close()
        output.end()
    }

    try {
        const db = openDatabase()
        try {
            await migrateDatabase(db)
            await createAdmin(db, name, pass)
        } finally {
            await db.end()
        }
    } catch (cause) {
        if ((cause as { code?: string }).code === 'ER_DUP_ENTRY') throw new Error('用户名已存在，未更改原账号或密码。')
        throw new Error('初始化失败，请检查数据库配置、连通性及建表和写入权限。')
    }
    console.info(`管理员 ${name} 已创建，可点击首页头像登录。`)
}

run().catch((error: Error) => {
    console.error(error.name === 'AbortError' ? '已取消，未写入数据库。' : error.message)
    process.exitCode = 1
})
