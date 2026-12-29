import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const samplePath = 'remaining.mjs'
export const worktreeNotes = 'worktree-notes.txt'
export const heldLead = (scenario) =>
    [
        'DESKTOP-TEAM-CANCEL',
        'DESKTOP-TEAM-ENGINE-EXIT',
        'DESKTOP-TEAM-NETWORK-DROP',
        'DESKTOP-TEAM-SERVICE-SWITCH',
    ].includes(scenario)
const testPath = 'remaining.test.mjs'
const initial = 'return total'
const subtraction = 'return total - done'
const clamped = 'return Math.max(0, total - done)'
const source = (line) => `function remaining(total, done) {\n    ${line}\n}\nexport { remaining }\n`
const tests = `import assert from 'node:assert/strict'
import test from 'node:test'
import { remaining } from './remaining.mjs'
test('normal completion', () => assert.equal(remaining(5, 2), 3))
test('excess completion', () => assert.equal(remaining(5, 8), 0))
`

export async function prepareTeamSample(project) {
    const git = spawnSync('git', ['init', '--quiet', project], { encoding: 'utf8' })
    assert.ifError(git.error)
    assert.equal(git.status, 0, git.stderr)
    await writeFile(join(project, samplePath), source(initial))
    await writeFile(join(project, testPath), tests)
}

export async function assertTeamSample(project, state) {
    const formula = { initial, subtraction, clamped }[state]
    assert(formula)
    assert.equal(await readFile(join(project, samplePath), 'utf8'), source(formula))
    assert.equal(await readFile(join(project, testPath), 'utf8'), tests)
    if (state === 'initial') return
    // Only the fixed fixture above is run. The team never receives a shell tool.
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', testPath], {
        cwd: project,
        encoding: 'utf8',
        timeout: 15000,
    })
    assert.ifError(result.error)
    assert.match(result.stdout, /# tests 2\r?\n/)
    assert.match(result.stdout, /^ok \d+ - normal completion/m)
    assert.match(
        result.stdout,
        state === 'clamped' ? /^ok \d+ - excess completion/m : /^not ok \d+ - excess completion/m,
    )
    assert.equal(result.status, state === 'clamped' ? 0 : 1, result.stdout)
}

export function parallelPerson(scenario, input) {
    if (scenario === 'DESKTOP-TEAM-WORKTREES') {
        for (const id of ['develop', 'notes'])
            if (
                input.includes(`\\"id\\":\\"${id}\\"`) &&
                input.includes('\\"isolatedWorktree\\":true') &&
                !input.includes('function_call_output')
            )
                return id
    }
    if (!scenario.startsWith('DESKTOP-TEAM-PARALLEL')) return
    for (const role of ['reviewer', 'tester'])
        if (input.includes(`\\"role\\":\\"${role}\\"`) && input.includes('Execute only the assigned')) return role
}

export function teamReply({ scenario, current, input, tools, tool, results }) {
    const readTools = ['aye_changes', 'aye_find', 'aye_read', 'aye_search']
    const editTools = ['aye_changes', 'aye_find', 'aye_propose', 'aye_read', 'aye_search']
    const read = () => tool('aye_read', { path: samplePath, start: 1, end: 4 })
    const patch = (before, after) => tool('aye_propose', { edits: [{ path: samplePath, before, after }] })
    const result = (summary, extra) => JSON.stringify({ summary, ...extra })
    if (current < 2 || heldLead(scenario)) {
        assert.deepEqual(tools, readTools)
        assert(input.includes('DESKTOP_LEAD_CONTEXT'))
        assert(input.includes(scenario))
        assert(!input.includes('DESKTOP_MEMBER_PRIVATE'))
        if (heldLead(scenario)) return
        if (current === 0) return read()
        const parallel = scenario.startsWith('DESKTOP-TEAM-PARALLEL')
        const roster =
            scenario === 'DESKTOP-TEAM-WORKTREES'
                ? [
                      ['桌面开发成员', 'develop', '完善剩余次数函数', [], ['保留函数'], [samplePath]],
                      ['桌面文档成员', 'notes', '更新核对说明', [], ['说明已核对'], [worktreeNotes]],
                      ['桌面审查成员', 'review', '审查合入结果', ['develop', 'notes'], ['确认文件修改'], [samplePath]],
                      ['桌面测试成员', 'test', '核对合入文件内容', ['review'], ['说明已更新'], [worktreeNotes]],
                  ]
                : [
                      ['桌面开发成员', 'develop', '实现剩余次数', [], ['普通输入返回剩余次数']],
                      ['桌面审查成员', 'review', '审查剩余次数', parallel ? [] : ['develop'], ['保留函数公开接口']],
                      ['桌面测试成员', 'test', '检查超额完成', parallel ? [] : ['review'], ['超额完成时返回 0']],
                  ].slice(parallel ? 1 : 0)
        const ids = new Map(
            [...input.matchAll(/\\"id\\":\\"([\da-f-]{36})\\",\\"name\\":\\"([^"\\]+)\\"/g)].map(([, id, name]) => [
                name,
                id,
            ]),
        )
        return result('团队负责人已完成工程分析', {
            steps: roster.map(([name, id, objective, dependsOn, acceptance, paths = [samplePath]]) => {
                assert(ids.has(name), 'The prompt should contain the frozen member ID')
                return { id, memberId: ids.get(name), objective, dependsOn, paths, acceptance }
            }),
        })
    }
    if (scenario === 'DESKTOP-TEAM-WORKTREES') {
        const stage = (path, before, after) => tool('aye_propose', { edits: [{ path, before, after }] })
        if (input.includes('\\"role\\":\\"developer\\"')) {
            assert(input.includes('\\"isolatedWorktree\\":true'))
            assert.deepEqual(tools, editTools)
            const notes = input.includes('\\"id\\":\\"notes\\"')
            if (!results.length) return notes ? tool('aye_read', { path: worktreeNotes, start: 1, end: 1 }) : read()
            if (results.length === 1) {
                assert(input.includes(notes ? 'verification pending' : clamped))
                return notes
                    ? stage(worktreeNotes, 'verification pending', 'verification complete')
                    : stage(samplePath, clamped, '// Verify excess completion.\n    ' + clamped)
            }
            assert.equal(results.length, 2)
            assert(input.includes('staged'))
            return result(notes ? '工作树说明已更新' : '工作树函数已更新')
        }
        assert.deepEqual(tools, readTools)
        assert(input.includes('工作树说明已更新'))
        assert(input.includes('工作树函数已更新'))
        if (input.includes('\\"role\\":\\"reviewer\\"')) {
            if (!results.length) return read()
            assert(input.includes('Verify excess completion.'))
            return result('已审查原工程中的修改', { passed: true, evidence: [samplePath + ':1-4'] })
        }
        return result('已安排核对原工程的说明', {
            check: { type: 'contains', path: worktreeNotes, expected: 'verification complete' },
        })
    }
    if (scenario.startsWith('DESKTOP-TEAM-PARALLEL')) {
        assert.deepEqual(tools, readTools)
        assert(!input.includes('DESKTOP_MEMBER_PRIVATE'))
        const role = parallelPerson(scenario, input)
        assert(role, 'The shared model must receive an independently assigned step')
        if (role === 'tester')
            return result('核对超额保护', { check: { type: 'contains', path: samplePath, expected: clamped } })
        if (!results.length) return read()
        assert(input.includes(clamped))
        return result('公开函数接口仍在', { passed: true, evidence: [samplePath + ':1-4'] })
    }
    const interrupted = [
        'DESKTOP-TEAM-DENY',
        'DESKTOP-TEAM-RESTART',
        'DESKTOP-TEAM-NETWORK-RECOVER',
        'DESKTOP-TEAM-ACCOUNT-SWITCH',
    ].includes(scenario)
    if (interrupted) {
        assert.deepEqual(tools, editTools)
        assert(input.includes('DESKTOP_MEMBER_PRIVATE'))
        if (current === 2) return read()
        if (current === 3) return patch(clamped, subtraction)
        assert.equal(current, 4)
        assert(input.includes('proposed'))
        return result('提交第二个任务的修改')
    }

    assert.equal(scenario, 'DESKTOP-TEAM-EXECUTION')
    const developer = current <= 5 || (current >= 9 && current <= 11)
    assert.deepEqual(tools, developer ? editTools : readTools)
    assert.equal(input.includes('DESKTOP_MEMBER_PRIVATE'), developer)
    switch (current) {
        case 2:
            return tool('aye_read', { path: testPath, start: 1, end: 4 })
        case 3:
            assert(input.includes('outside the authorized scope'))
            assert(!input.includes('node:test'))
            return read()
        case 4:
            assert(input.includes(source(initial).split('\n')[1]))
            return patch(initial, subtraction)
        case 5:
        case 11:
            assert(input.includes('proposed'))
            return result(current === 5 ? '初次修改已提交审批' : '返工已提交审批')
        case 6:
        case 12:
            assert(input.includes(current === 6 ? '初次修改已提交审批' : '返工已提交审批'))
            return read()
        case 7:
        case 13:
            assert(input.includes(current === 7 ? subtraction : clamped))
            return result('公开函数接口仍在', { passed: true, evidence: [samplePath + ':1-4'] })
        case 8:
        case 14:
            assert(input.includes('公开函数接口仍在'))
            assert(input.includes('\\"changes\\":[\\"remaining.mjs\\"]'))
            return result('核对超额保护', { check: { type: 'contains', path: samplePath, expected: clamped } })
        case 9:
            assert(input.includes('textMissing'))
            return read()
        case 10:
            assert(input.includes(subtraction))
            return patch(subtraction, clamped)
        default:
            throw new Error('Unexpected team request')
    }
}
